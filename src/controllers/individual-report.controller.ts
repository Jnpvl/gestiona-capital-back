import type { Request, Response, NextFunction } from "express";
import { z } from "zod";
import { AppError } from "../errors/app-error";
import { findCompanyById } from "../repositories/company.repository";
import {
  assertCompanyStaffAccess,
  getStaffScope,
} from "../shared/auth/staff-scope";
import { generateIndividualReport } from "../services/individual-report.service";

const query = z.object({
  year: z.coerce.number().int().min(2000).max(2100),
  guide: z.enum(["nom035_guia2", "nom035_guia3"]).optional(),
});

export async function individualReport(req: Request, res: Response, next: NextFunction) {
  try {
    const auth = req.auth;
    if (!auth) {
      throw new AppError(403, "No tienes acceso a reportes individuales", "FORBIDDEN");
    }

    let companyId: string;
    if (auth.accountType === "company") {
      companyId = z.uuid().parse(auth.sub);
    } else if (auth.accountType === "staff") {
      const scope = getStaffScope(auth);
      companyId = z.uuid().parse(req.params.id);
      const company = await findCompanyById(companyId);
      if (!company) {
        throw new AppError(404, "Empresa no encontrada", "COMPANY_NOT_FOUND");
      }
      assertCompanyStaffAccess(company.createdByStaffId, scope);
    } else {
      throw new AppError(403, "No tienes acceso a reportes individuales", "FORBIDDEN");
    }

    const studentId = z.uuid().parse(req.params.studentId);
    const { year, guide } = query.parse(req.query);
    const report = await generateIndividualReport(companyId, studentId, year, guide);
    res.setHeader("Cache-Control", "private, no-store");
    // inline: permite vista previa en iframe; la descarga se hace desde el cliente con el blob.
    res.setHeader("Content-Disposition", `inline; filename="${report.filename}"`);
    res.type("application/pdf").send(Buffer.from(report.bytes));
  } catch (error) {
    next(error);
  }
}
