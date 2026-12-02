import type { Request, Response, NextFunction } from "express";
import { z } from "zod";
import { pool } from "../config/database";
import { AppError } from "../errors/app-error";
import { findCompanyById } from "../repositories/company.repository";
import { findCompanyCompletedResponses } from "../repositories/form.repository";
import { assertCompanyStaffAccess, getStaffScope } from "../shared/auth/staff-scope";
import { findCompanyAssignedFormKeys, findCompanyDemographics, findGuideSampling } from "../repositories/form.repository";
import { representativeSampleSize } from "../shared/forms/sampling";
import { FORM_DEFINITIONS, riskLevel, scoreForm, type RiskLevel } from "../shared/forms";
import { buildReportHierarchy, renderGeneralReportPreview } from "../services/individual-report-pdf";

const query = z.object({ year: z.coerce.number().int().min(2000).max(2100) });

export async function generalReportPreview(req: Request, res: Response, next: NextFunction) {
  try {
    const auth = req.auth;
    if (!auth) throw new AppError(403, "No tienes acceso a reportes", "FORBIDDEN");

    let companyId: string;
    if (auth.accountType === "company") {
      companyId = z.uuid().parse(auth.sub);
    } else if (auth.accountType === "staff") {
      const scope = getStaffScope(auth);
      companyId = z.uuid().parse(req.params.id);
      const scopedCompany = await findCompanyById(companyId);
      if (!scopedCompany) throw new AppError(404, "Empresa no encontrada", "COMPANY_NOT_FOUND");
      assertCompanyStaffAccess(scopedCompany.createdByStaffId, scope);
    } else {
      throw new AppError(403, "No tienes acceso a reportes", "FORBIDDEN");
    }

    const { year } = query.parse(req.query);
    const company = await findCompanyById(companyId);
    if (!company) throw new AppError(404, "Empresa no encontrada", "COMPANY_NOT_FOUND");
    const [advisor, evaluationPeriod, assignedFormKeys] = await Promise.all([
      pool.query<{
        logo_url: string | null;
        signature_url: string | null;
        name: string | null;
        first_names: string | null;
        paternal_last_name: string | null;
        maternal_last_name: string | null;
        professional_license: string | null;
        professional_area: string | null;
        career: string | null;
      }>(
        `SELECT s.logo_url, s.signature_url, s.name, s.first_names, s.paternal_last_name,
                s.maternal_last_name, s.professional_license, s.professional_area, s.career
           FROM companies c JOIN staff s ON s.id = c.created_by_staff_id WHERE c.id = $1 LIMIT 1`,
        [companyId],
      ),
      pool.query<{ started_at: Date | null; completed_at: Date | null }>(
        `SELECT MIN(a.created_at) AS started_at,
                MAX(r.completed_at) FILTER (WHERE r.status = 'completed' AND r.form_key IN ('nom035_guia1', 'nom035_guia2', 'nom035_guia3')) AS completed_at
           FROM form_assignments a
           LEFT JOIN form_responses r ON r.assignment_id = a.id
          WHERE a.company_id = $1 AND a.evaluation_year = $2`,
        [companyId, year],
      ),
      findCompanyAssignedFormKeys(companyId, year),
    ]);
    const riskGuide = company.workersCount != null && company.workersCount > 50
      ? (assignedFormKeys.includes("nom035_guia3") ? "nom035_guia3" : assignedFormKeys.includes("nom035_guia2") ? "nom035_guia2" : null)
      : company.workersCount != null && company.workersCount >= 16
        ? (assignedFormKeys.includes("nom035_guia2") ? "nom035_guia2" : assignedFormKeys.includes("nom035_guia3") ? "nom035_guia3" : null)
        : (assignedFormKeys.includes("nom035_guia3") ? "nom035_guia3" : assignedFormKeys.includes("nom035_guia2") ? "nom035_guia2" : null);
    const [guide3Sampling, completedResponseCounts, completedResponses, demographicProfiles] = await Promise.all([
      riskGuide === "nom035_guia3" ? findGuideSampling(companyId, "nom035_guia3", year) : Promise.resolve(null),
      pool.query<{ form_key: string; completed: string; surveyed: string }>(
        `SELECT r.form_key,
                COUNT(DISTINCT r.student_id) FILTER (WHERE r.status = 'completed')::text AS completed,
                COUNT(DISTINCT r.student_id)::text AS surveyed
           FROM form_responses r
           JOIN form_assignments a ON a.id = r.assignment_id
          WHERE a.company_id = $1 AND a.evaluation_year = $2
            AND r.form_key IN ('nom035_guia1', 'nom035_guia2', 'nom035_guia3')
          GROUP BY r.form_key`,
        [companyId, year],
      ),
      findCompanyCompletedResponses(companyId, year),
      findCompanyDemographics(companyId, year),
    ]);
    const completedByGuide = new Map(completedResponseCounts.rows.map(row => [row.form_key, Number(row.completed)]));
    const surveyedByGuide = new Map(completedResponseCounts.rows.map(row => [row.form_key, Number(row.surveyed)]));
    const workersTotal = company.workersCount ?? company.studentsCount;
    const guide1Surveyed = surveyedByGuide.get("nom035_guia1") ?? 0;
    const guide1Responses = completedResponses.filter(row => row.formKey === "nom035_guia1");
    const guide1ClinicalResponses = guide1Responses.filter(row => scoreForm(FORM_DEFINITIONS.nom035_guia1, row.answers).requiresClinicalAssessment);
    const clinicalCount = guide1ClinicalResponses.length;
    const riskResponses = riskGuide ? completedResponses.filter(row => row.formKey === riskGuide) : [];
    const riskScores = riskGuide
      ? riskResponses.map(row => scoreForm(FORM_DEFINITIONS[riskGuide], row.answers)).filter(score => score.final)
      : [];
    const riskByStudent = new Map(riskResponses.map(row => [row.studentId, scoreForm(FORM_DEFINITIONS[riskGuide!], row.answers)]));
    const selectedForDemographics = riskGuide === "nom035_guia3" && guide3Sampling?.mode === "sample"
      ? new Set(guide3Sampling.selectedStudentIds)
      : null;
    const demographicRows = demographicProfiles.filter(profile => !selectedForDemographics || selectedForDemographics.has(profile.student_id));
    const demographicEvaluations = new Set(demographicRows
      .filter(profile => !!riskByStudent.get(profile.student_id)?.final)
      .map(profile => profile.student_id)).size;
    const finalCutoffs = riskGuide ? FORM_DEFINITIONS[riskGuide].scoring?.finalCutoffs ?? [] : [];
    const demographicSections = FORM_DEFINITIONS.nom035_guia5.sections.flatMap(section => section.questions.map(question => {
      const groups = new Map<string, { evaluations: number; scoreSum: number; levels: Record<RiskLevel, number> }>();
      for (const profile of demographicRows) {
        const raw = profile.answers[question.id]?.trim();
        if (!raw) continue;
        const name = question.options?.find(option => option.value === raw)?.label ?? raw;
        const group = groups.get(name) ?? { evaluations: 0, scoreSum: 0, levels: { nulo: 0, bajo: 0, medio: 0, alto: 0, muy_alto: 0 } };
        const result = riskByStudent.get(profile.student_id)?.final;
        if (result) {
          group.evaluations++;
          group.scoreSum += result.value;
          group.levels[result.level]++;
        }
        groups.set(name, group);
      }
      return {
        id: question.id,
        name: question.text.replace(/:$/, ""),
        groups: [...groups.entries()].map(([name, group]) => {
          const averageScore = group.evaluations > 0 ? group.scoreSum / group.evaluations : null;
          const globalLevel = averageScore != null && finalCutoffs.length
            ? riskLevel(averageScore, finalCutoffs)
            : null;
          return {
            name,
            evaluations: group.evaluations,
            levels: group.levels,
            globalLevel,
          };
        }).sort((a, b) => b.evaluations - a.evaluations || a.name.localeCompare(b.name, "es")),
      };
    }).filter(field => field.groups.length));
    const riskHierarchies = riskGuide
      ? riskResponses.map(row => buildReportHierarchy({
          key: riskGuide,
          status: "completed",
          answers: row.answers,
          completedAt: row.completedAt,
          score: scoreForm(FORM_DEFINITIONS[riskGuide], row.answers),
        }))
      : [];
    const hierarchyLevels: RiskLevel[] = ["nulo", "bajo", "medio", "alto", "muy_alto"];
    const riskHierarchy = riskHierarchies[0]?.map((entry, index) => {
      const entries = riskHierarchies.map(hierarchy => hierarchy[index]).filter(Boolean);
      const levelCounts = new Map<RiskLevel, number>(hierarchyLevels.map(level => [level, 0]));
      for (const item of entries) if (item.level) levelCounts.set(item.level, (levelCounts.get(item.level) ?? 0) + 1);
      const level = [...hierarchyLevels].reverse().reduce<RiskLevel | null>((selected, candidate) =>
        (levelCounts.get(candidate) ?? 0) > (selected ? levelCounts.get(selected) ?? 0 : 0) ? candidate : selected, null);
      return {
        kind: entry.kind,
        name: entry.name,
        domainName: entry.domainName,
        averageScore: entries.length ? entries.reduce((total, item) => total + item.value, 0) / entries.length : 0,
        level,
        items: entry.items,
      };
    }) ?? [];
    const riskCounts: Record<RiskLevel, number> = { nulo: 0, bajo: 0, medio: 0, alto: 0, muy_alto: 0 };
    for (const score of riskScores) if (score.final) riskCounts[score.final.level]++;
    const averageScore = riskScores.length
      ? riskScores.reduce((total, score) => total + (score.final?.value ?? 0), 0) / riskScores.length
      : null;
    const globalLevel = averageScore != null && riskGuide
      ? riskLevel(averageScore, FORM_DEFINITIONS[riskGuide].scoring?.finalCutoffs ?? [])
      : null;
    const violenceCount = riskScores.filter(score => score.domains?.some(domain => domain.key === "violencia" && ["alto", "muy_alto"].includes(domain.level))).length;
    const violenceEmployeeNames = riskResponses.flatMap(row => {
      const score = scoreForm(FORM_DEFINITIONS[riskGuide!], row.answers);
      return score.domains?.some(domain => domain.key === "violencia" && ["alto", "muy_alto"].includes(domain.level)) ? [row.employeeName] : [];
    });
    const thirdLevelStudentIds = new Set<string>(guide1ClinicalResponses.map(row => row.studentId));
    riskResponses.forEach(row => {
      const score = scoreForm(FORM_DEFINITIONS[riskGuide!], row.answers);
      if ((score.final?.level && ["alto", "muy_alto"].includes(score.final.level))
        || score.domains?.some(domain => domain.key === "violencia" && ["alto", "muy_alto"].includes(domain.level))) {
        thirdLevelStudentIds.add(row.studentId);
      }
    });
    const emptyRiskCounts = (): Record<RiskLevel, number> => ({ nulo: 0, bajo: 0, medio: 0, alto: 0, muy_alto: 0 });
    const categoryDistributions = riskGuide
      ? (FORM_DEFINITIONS[riskGuide].scoring?.categories ?? []).map(category => {
          const levels = emptyRiskCounts();
          for (const score of riskScores) {
            const result = score.categories?.find(item => item.key === category.key);
            if (result) levels[result.level]++;
          }
          return { name: category.name, levels };
        })
      : [];
    const domainDistributions = riskGuide
      ? (FORM_DEFINITIONS[riskGuide].scoring?.categories ?? []).flatMap(category =>
          category.domains.map(domain => {
            const levels = emptyRiskCounts();
            for (const score of riskScores) {
              const result = score.domains?.find(item => item.key === domain.key && item.categoryKey === category.key);
              if (result) levels[result.level]++;
            }
            return { name: domain.name, levels };
          }),
        )
      : [];
    const departmentQuestion = FORM_DEFINITIONS.nom035_guia5.sections.flatMap(section => section.questions).find(question => question.id === "departamento");
    const departmentByStudent = new Map(demographicRows.map(profile => {
      const raw = profile.answers.departamento?.trim() ?? "";
      const label = departmentQuestion?.options?.find(option => option.value === raw)?.label ?? raw;
      return [profile.student_id, label] as const;
    }));
    // Departamentos por puntaje promedio del dominio (Guía II/III), no por conteo individual de niveles.
    const domainCutoffsByName = new Map<string, number[]>(
      (riskGuide ? FORM_DEFINITIONS[riskGuide].scoring?.categories ?? [] : []).flatMap(category =>
        category.domains.map(domain => [domain.name, [...domain.cutoffs]] as const),
      ),
    );
    const departmentDomainTotals = new Map<string, Map<string, { sum: number; count: number }>>();
    for (const row of riskResponses) {
      const department = departmentByStudent.get(row.studentId)?.toLocaleUpperCase("es-MX") || "SIN DEPARTAMENTO REGISTRADO";
      const score = scoreForm(FORM_DEFINITIONS[riskGuide!], row.answers);
      for (const domain of score.domains ?? []) {
        const byDepartment = departmentDomainTotals.get(domain.name) ?? new Map();
        const stats = byDepartment.get(department) ?? { sum: 0, count: 0 };
        stats.sum += domain.value;
        stats.count += 1;
        byDepartment.set(department, stats);
        departmentDomainTotals.set(domain.name, byDepartment);
      }
    }
    const riskDepartmentFindings = new Map<string, { critical: Set<string>; medium: Set<string> }>();
    for (const [domainName, byDepartment] of departmentDomainTotals) {
      const cutoffs = domainCutoffsByName.get(domainName) ?? [];
      const findings = { critical: new Set<string>(), medium: new Set<string>() };
      for (const [department, stats] of byDepartment) {
        if (!stats.count || !cutoffs.length) continue;
        const level = riskLevel(stats.sum / stats.count, cutoffs);
        if (level === "alto" || level === "muy_alto") findings.critical.add(department);
        else if (level === "medio") findings.medium.add(department);
      }
      riskDepartmentFindings.set(domainName, findings);
    }
    const riskDepartmentRows = [...riskDepartmentFindings.entries()].map(([domainName, findings]) => ({
      domainName,
      criticalDepartments: [...findings.critical].sort((a, b) => a.localeCompare(b, "es")),
      mediumDepartments: [...findings.medium].sort((a, b) => a.localeCompare(b, "es")),
    }));
    const topDistribution = (items: typeof categoryDistributions) => {
      if (!items.length || riskScores.length === 0) return null;
      const top = items.reduce((best, item) => {
        const itemCritical = item.levels.alto + item.levels.muy_alto;
        const bestCritical = best.levels.alto + best.levels.muy_alto;
        return itemCritical > bestCritical || (itemCritical === bestCritical && item.levels.medio > best.levels.medio) ? item : best;
      });
      return {
        name: top.name,
        criticalPercentage: ((top.levels.alto + top.levels.muy_alto) / riskScores.length) * 100,
        mediumPercentage: (top.levels.medio / riskScores.length) * 100,
      };
    };
    const addressParts = [
      [company.addressStreet, company.addressExteriorNumber].filter(Boolean).join(" "),
      company.addressInteriorNumber ? `Interior ${company.addressInteriorNumber}` : null,
      company.addressBetweenStreet1 || company.addressBetweenStreet2
        ? `Entre ${[company.addressBetweenStreet1, company.addressBetweenStreet2].filter(Boolean).join(" y ")}`
        : null,
      company.addressNeighborhood ? `Col. ${company.addressNeighborhood}` : null,
      company.addressPostalCode ? `C.P. ${company.addressPostalCode}` : null,
      company.addressCity,
      company.addressMunicipality && company.addressMunicipality.trim().toLocaleLowerCase("es-MX") !== company.addressCity?.trim().toLocaleLowerCase("es-MX")
        ? `Municipio ${company.addressMunicipality}`
        : null,
      company.addressState,
      company.addressCountry,
    ].map(part => part?.trim()).filter((part): part is string => !!part);
    const bytes = await renderGeneralReportPreview({
      companyId,
      companyName: company.name,
      companyAddress: addressParts.length ? addressParts.join(", ") : company.address?.trim() || "",
      activityMain: company.activityMain?.trim() || "",
      workersTotal,
      guide1Completed: completedByGuide.get("nom035_guia1") ?? 0,
      guide1Surveyed,
      riskGuide,
      riskGuideSurveyed: riskGuide ? surveyedByGuide.get(riskGuide) ?? 0 : 0,
      riskEvaluationsCompleted: riskGuide ? completedByGuide.get(riskGuide) ?? 0 : 0,
      riskSampleSize: representativeSampleSize(guide1Surveyed || workersTotal),
      guide3SamplingMode: guide3Sampling?.mode ?? null,
      executiveResults: {
        evaluations: riskScores.length,
        averageScore,
        globalLevel,
        levels: riskCounts,
        violenceCount,
        guide1Evaluated: guide1Responses.length,
        clinicalCount,
        thirdLevelEmployees: thirdLevelStudentIds.size,
        clinicalEmployees: guide1ClinicalResponses.map(row => row.employeeName),
        violenceEmployees: violenceEmployeeNames,
      },
      riskDistributions: {
        categories: categoryDistributions,
        domains: domainDistributions,
        categoryTop: topDistribution(categoryDistributions),
        domainTop: topDistribution(domainDistributions),
      },
      riskHierarchy,
      riskDepartmentFindings: riskDepartmentRows,
      demographicSections,
      demographicEvaluations,
      year,
      // Fecha de descarga del global = último cuestionario completado (I/II/III).
      generatedAt: evaluationPeriod.rows[0]?.completed_at?.toISOString() ?? new Date().toISOString(),
      periodStartAt: evaluationPeriod.rows[0]?.started_at?.toISOString() ?? null,
      periodEndAt: evaluationPeriod.rows[0]?.completed_at?.toISOString() ?? null,
      advisorLogoUrl: advisor.rows[0]?.logo_url ?? null,
      advisorSignatureUrl: advisor.rows[0]?.signature_url ?? null,
      advisorName: [advisor.rows[0]?.paternal_last_name, advisor.rows[0]?.maternal_last_name, advisor.rows[0]?.first_names]
        .filter((part): part is string => !!part?.trim()).map(part => part.trim()).join(" ") || advisor.rows[0]?.name || null,
      advisorSpecialty: advisor.rows[0]?.professional_area?.trim() || advisor.rows[0]?.career?.trim() || null,
      advisorLicense: advisor.rows[0]?.professional_license?.trim() || null,
      employerRepresentative: company.employerRepresentative?.trim() || null,
    });
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("Content-Disposition", `inline; filename="REPORTE_GENERAL_NOM035_${year}.pdf"`);
    res.type("application/pdf").send(Buffer.from(bytes));
  } catch (error) {
    next(error);
  }
}
