import fs from "node:fs/promises";
import path from "node:path";
import fontkit from "@pdf-lib/fontkit";
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFImage, type PDFPage } from "pdf-lib";
import { env } from "../config/env";
import { FORM_DEFINITIONS, FREQUENCY_OPTIONS, YES_NO_OPTIONS, RISK_LEVEL_ACTION, RISK_LEVEL_LABEL, isSectionVisible,
  type FormDefinition, type FormQuestion, type RiskLevel } from "../shared/forms";
import type { IndividualReportData, ReportGuide } from "./individual-report.service";

export async function embedAdvisorLogo(
  doc: PDFDocument,
  fileUrl?: string | null,
  options?: { forceWhite?: boolean },
): Promise<PDFImage | null> {
  if (!fileUrl) return null;
  try {
    let absolutePath: string | null = null;
    if (fileUrl.startsWith("/uploads/")) {
      absolutePath = path.join(env.uploadsDir, fileUrl.replace(/^\/uploads\//, ""));
    } else if (fileUrl.startsWith("/templates/")) {
      absolutePath = path.join(process.cwd(), "assets/templates", path.basename(fileUrl));
    }
    if (!absolutePath) return null;
    const fileBytes = await fs.readFile(absolutePath);
    const sharp = (await import("sharp")).default;
    let pngBytes: Buffer;
    if (options?.forceWhite) {
      const { data, info } = await sharp(fileBytes).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
      for (let i = 0; i < data.length; i += 4) {
        if (data[i + 3] < 10) continue;
        data[i] = 255;
        data[i + 1] = 255;
        data[i + 2] = 255;
      }
      pngBytes = await sharp(data, { raw: { width: info.width, height: info.height, channels: 4 } }).png().toBuffer();
    } else {
      const isJpeg = fileBytes[0] === 0xff && fileBytes[1] === 0xd8;
      const isPng = fileBytes[0] === 0x89 && fileBytes[1] === 0x50 && fileBytes[2] === 0x4e && fileBytes[3] === 0x47;
      if (isJpeg) return doc.embedJpg(fileBytes);
      if (isPng) return doc.embedPng(fileBytes);
      pngBytes = await sharp(fileBytes).png().toBuffer();
    }
    return doc.embedPng(pngBytes);
  } catch {
    return null;
  }
}

/** Portada e índice del reporte general, servidos como PDF en línea para revisión. */
export async function renderGeneralReportPreview(input: {
  companyId: string;
  companyName: string;
  companyAddress: string;
  activityMain: string;
  year: number;
  generatedAt: string;
  periodStartAt: string | null;
  periodEndAt: string | null;
  workersTotal: number;
  guide1Completed: number;
  /** Empleados a los que se asignó Guía I (encuestados), no el tamaño registrado de la empresa. */
  guide1Surveyed: number;
  riskGuide: "nom035_guia2" | "nom035_guia3" | null;
  /** Empleados encuestados en la guía de riesgo (II o III). */
  riskGuideSurveyed: number;
  riskEvaluationsCompleted: number;
  riskSampleSize: number;
  guide3SamplingMode: "census" | "sample" | null;
  executiveResults: {
    evaluations: number;
    averageScore: number | null;
    globalLevel: RiskLevel | null;
    levels: Record<RiskLevel, number>;
    violenceCount: number;
    guide1Evaluated: number;
    clinicalCount: number;
    thirdLevelEmployees: number;
    clinicalEmployees: string[];
    violenceEmployees: string[];
  };
  riskDistributions: {
    categories: { name: string; levels: Record<RiskLevel, number> }[];
    domains: { name: string; levels: Record<RiskLevel, number> }[];
    categoryTop: { name: string; criticalPercentage: number; mediumPercentage: number } | null;
    domainTop: { name: string; criticalPercentage: number; mediumPercentage: number } | null;
  };
  riskHierarchy: {
    kind: "category" | "domain" | "dimension";
    name: string;
    domainName?: string;
    averageScore: number;
    level: RiskLevel | null;
    items?: number[];
  }[];
  riskDepartmentFindings: { domainName: string; criticalDepartments: string[]; mediumDepartments: string[] }[];
  demographicSections: {
    id?: string;
    name: string;
    groups: {
      name: string;
      evaluations: number;
      levels: Record<RiskLevel, number>;
      globalLevel?: RiskLevel | null;
    }[];
  }[];
  demographicEvaluations: number;
  advisorLogoUrl?: string | null;
  advisorSignatureUrl?: string | null;
  advisorName?: string | null;
  advisorSpecialty?: string | null;
  advisorLicense?: string | null;
  employerRepresentative?: string | null;
}): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const italic = await doc.embedFont(StandardFonts.HelveticaOblique);
  const page = doc.addPage([612, 792]);
  const blue = rgb(0.18, 0.19, 0.57);
  const ink = rgb(0.16, 0.16, 0.18);
  const muted = rgb(0.42, 0.43, 0.46);
  const dynamicBlack = rgb(0, 0, 0);
  const white = rgb(1, 1, 1);
  const pageWidth = 612;
  const pageHeight = 792;
  const margin = 56;
  const width = pageWidth - margin * 2;
  // Tipografía alineada al reporte individual: cuerpo 11, encabezados 12, título 20.
  const BODY_SIZE = 11;
  const BODY_GAP = 13;
  const PAGE_BOTTOM = 72;
  const PAGE_TOP = 724;

  // Portada oscura a página completa con marca de agua.
  try {
    const bgBytes = await fs.readFile(path.join(process.cwd(), "assets/templates/general-report-cover-bg.jpg"));
    const bg = await doc.embedJpg(bgBytes);
    const scale = Math.max(pageWidth / bg.width, pageHeight / bg.height);
    const bgWidth = bg.width * scale;
    const bgHeight = bg.height * scale;
    page.drawImage(bg, {
      x: (pageWidth - bgWidth) / 2,
      y: (pageHeight - bgHeight) / 2,
      width: bgWidth,
      height: bgHeight,
    });
  } catch {
    page.drawRectangle({ x: 0, y: 0, width: pageWidth, height: pageHeight, color: rgb(0.17, 0.17, 0.19) });
  }

  const logoHeight = 42;
  let logoX = margin;
  try {
    const logo = await doc.embedPng(await fs.readFile(path.join(process.cwd(), "assets/templates/logo-white.png")));
    const logoWidth = (logo.width / logo.height) * logoHeight;
    page.drawImage(logo, {
      x: logoX,
      y: pageHeight - 56 - logoHeight,
      width: logoWidth,
      height: logoHeight,
    });
    logoX += logoWidth + 14;
  } catch {
    page.drawText("Gestiona CAPITAL HUMANO", {
      x: margin, y: pageHeight - 72, size: 14, font: bold, color: white,
    });
    logoX = margin + 180;
  }

  const advisor = await embedAdvisorLogo(doc, input.advisorLogoUrl);
  if (advisor) {
    const advisorWidth = Math.min((advisor.width / advisor.height) * logoHeight, 140);
    const advisorDrawHeight = (advisor.height / advisor.width) * advisorWidth;
    page.drawImage(advisor, {
      x: logoX,
      y: pageHeight - 56 - advisorDrawHeight,
      width: advisorWidth,
      height: advisorDrawHeight,
    });
  }

  // Bloque central tipográfico (alineado a la izquierda, sobre el espacio libre del fondo).
  const titleSize = 28;
  const subtitleSize = 16;
  const reportSize = 14;
  let coverY = pageHeight * 0.52;
  page.drawText("NOM-035-STPS:", {
    x: margin, y: coverY, size: titleSize, font: bold, color: white,
  });
  coverY -= titleSize + 10;
  page.drawText("Identificación, análisis y prevención.", {
    x: margin, y: coverY, size: subtitleSize, font: italic, color: white,
  });
  coverY -= 18;
  page.drawLine({
    start: { x: margin, y: coverY },
    end: { x: margin + 168, y: coverY },
    thickness: 0.9,
    color: white,
  });
  coverY -= 22;
  page.drawText("Informe de resultados", {
    x: margin, y: coverY, size: reportSize, font: regular, color: white,
  });

  const company = normalizeDynamicText(input.companyName);
  const footerDate = longDate(input.periodEndAt) ?? longDate(input.generatedAt) ?? "Sin fecha";
  const footerSize = 10;
  const wrapFooter = (text: string) => {
    const lines: string[] = [];
    let current = "";
    for (const word of text.split(/\s+/).filter(Boolean)) {
      const next = current ? `${current} ${word}` : word;
      if (italic.widthOfTextAtSize(next, footerSize) > width * 0.72 && current) {
        lines.push(current);
        current = word;
      } else current = next;
    }
    if (current) lines.push(current);
    return lines;
  };
  const companyLines = wrapFooter(company);
  const dateLines = wrapFooter(footerDate);
  let footerY = 78 + (companyLines.length + dateLines.length - 1) * 14;
  companyLines.forEach((line) => {
    page.drawText(line, { x: margin, y: footerY, size: footerSize, font: italic, color: white });
    footerY -= 14;
  });
  dateLines.forEach((line) => {
    page.drawText(line, { x: margin, y: footerY, size: footerSize, font: italic, color: white });
    footerY -= 14;
  });

  // Página 2: índice. Los folios se escriben al final, cuando el paginado ya está cerrado.
  const contentsPage = doc.addPage([612, 792]);
  const contentX = 58;
  const pageNumberColumn = 520;
  let y = PAGE_TOP;
  {
    const contentsTitle = "CONTENIDO";
    const contentsTitleSize = 20;
    const contentsTitleWidth = bold.widthOfTextAtSize(contentsTitle, contentsTitleSize);
    contentsPage.drawText(contentsTitle, {
      x: (pageWidth - contentsTitleWidth) / 2,
      y,
      size: contentsTitleSize,
      font: bold,
      color: blue,
    });
  }
  y -= 48;
  type TocSection = "A" | "B" | "C" | "D" | "E" | "F" | "G" | "H";
  const sectionStartPage: Partial<Record<TocSection, number>> = {};
  const tocNumberSlots: { section: TocSection; y: number }[] = [];
  const indexRows: { text: string; section: TocSection; indent?: number; bold?: boolean; after?: number }[] = [
    { text: "A) Datos del centro de trabajo verificado:", section: "A", bold: true, after: 5 },
    { text: "1. Nombre, denominación o razón social;", section: "A", indent: 20 },
    { text: "2. Domicilio;", section: "A", indent: 20 },
    { text: "3. Actividad principal;", section: "A", indent: 20, after: 12 },
    { text: "B) Objetivo;", section: "B", bold: true, after: 12 },
    { text: "C) Actividad principal;", section: "C", bold: true, after: 12 },
    { text: "D) Método utilizado conforme al numeral 7.4 de la presente Norma;", section: "D", bold: true, after: 12 },
    { text: "E) Resultados obtenidos de acuerdo con el numeral 7.4, inciso d), de esta Norma;", section: "E", bold: true, after: 12 },
    { text: "F) Conclusiones;", section: "F", bold: true, after: 12 },
    { text: "G) Recomendaciones y acciones de intervención, en su caso;", section: "G", bold: true, after: 12 },
    { text: "H) Datos del responsable de la evaluación:", section: "H", bold: true, after: 5 },
    { text: "1. Nombre completo;", section: "H", indent: 20 },
    { text: "2. Número de cédula profesional, en su caso.", section: "H", indent: 20, after: 12 },
  ];
  for (const row of indexRows) {
    const x = contentX + (row.indent ?? 0);
    const font = row.bold ? bold : regular;
    const size = 10.5;
    const maxTextWidth = pageNumberColumn - x - 10;
    const words = row.text.split(/\s+/);
    const lines: string[] = [];
    let line = "";
    for (const word of words) {
      const candidate = line ? `${line} ${word}` : word;
      if (font.widthOfTextAtSize(candidate, size) > maxTextWidth && line) {
        lines.push(line);
        line = word;
      } else line = candidate;
    }
    if (line) lines.push(line);
    for (const [lineIndex, text] of lines.entries()) {
      contentsPage.drawText(text, { x, y, size, font, color: ink });
      if (lineIndex === lines.length - 1) {
        const dotsStart = x + font.widthOfTextAtSize(text, size) + 6;
        const dotSize = regular.widthOfTextAtSize("· ", 8);
        let dots = "";
        while (dotsStart + regular.widthOfTextAtSize(dots, 8) + dotSize < pageNumberColumn - 5) dots += "· ";
        if (dots) contentsPage.drawText(dots, { x: dotsStart, y, size: 8, font: regular, color: muted });
        tocNumberSlots.push({ section: row.section, y });
      }
      y -= 16;
    }
    y -= row.after ?? 1;
  }

  // Página 3: identificación del centro de trabajo, objetivo y actividad.
  let infoPage = doc.addPage([612, 792]);
  sectionStartPage.A = sectionStartPage.B = sectionStartPage.C = doc.getPageCount();
  const infoMargin = 56.7;
  const infoWidth = 612 - infoMargin * 2;
  const infoInk = rgb(0.15, 0.15, 0.17);
  let infoY = PAGE_TOP;
  const nextInfoPage = () => {
    infoPage = doc.addPage([612, 792]);
    infoY = PAGE_TOP;
  };
  const ensureInfoSpace = (height: number) => {
    if (infoY - height < PAGE_BOTTOM) nextInfoPage();
  };
  const PARA_AFTER = 10;
  const SECTION_BEFORE = 16;
  const SECTION_AFTER = 14;
  const infoWrap = (
    text: string,
    x: number,
    maxWidth: number,
    font: PDFFont,
    size: number,
    lineGap: number,
    justify = false,
    after = PARA_AFTER,
    color = infoInk,
  ) => {
    const lines: string[] = [];
    for (const paragraph of text.split(/\r?\n/)) {
      let line = "";
      for (const word of paragraph.split(/\s+/).filter(Boolean)) {
        const next = line ? `${line} ${word}` : word;
        if (font.widthOfTextAtSize(next, size) > maxWidth && line) {
          lines.push(line);
          line = word;
        } else line = next;
      }
      if (line) lines.push(line);
    }
    lines.forEach((textLine, index) => {
      ensureInfoSpace(lineGap);
      const words = textLine.split(" ");
      if (justify && index < lines.length - 1 && words.length > 1) {
        const wordsWidth = words.reduce((total, word) => total + font.widthOfTextAtSize(word, size), 0);
        const gap = (maxWidth - wordsWidth) / (words.length - 1);
        let currentX = x;
        for (const word of words) {
          infoPage.drawText(word, { x: currentX, y: infoY, size, font, color });
          currentX += font.widthOfTextAtSize(word, size) + gap;
        }
      } else infoPage.drawText(textLine, { x, y: infoY, size, font, color });
      infoY -= lineGap;
    });
    infoY -= after;
  };
  const sectionHeading = (text: string) => {
    // Reserva encabezado + primeras líneas del contenido para no dejar la sección sola.
    ensureInfoSpace(12 + SECTION_AFTER + BODY_GAP * 3);
    infoY -= SECTION_BEFORE;
    infoPage.drawText(text, { x: infoMargin, y: infoY, size: 12, font: bold, color: blue });
    infoY -= SECTION_AFTER;
  };
  {
    const reportTitle = "REPORTE EMPRESARIAL";
    const reportTitleSize = 20;
    const reportTitleWidth = bold.widthOfTextAtSize(reportTitle, reportTitleSize);
    infoPage.drawText(reportTitle, {
      x: infoMargin + (infoWidth - reportTitleWidth) / 2,
      y: infoY,
      size: reportTitleSize,
      font: bold,
      color: blue,
    });
  }
  // Separación extra entre el título y el subtítulo NOM-035.
  infoY -= 42;
  infoWrap("NOM-035-STPS - FACTORES DE RIESGO PSICOSOCIAL EN EL TRABAJO: IDENTIFICACIÓN, ANÁLISIS Y PREVENCIÓN", infoMargin, infoWidth, bold, 12, 15, true, 18);
  infoWrap(`Periodo de evaluación: ${longDate(input.periodStartAt) ?? "Sin fecha de asignación registrada"} al ${longDate(input.periodEndAt) ?? "Pendiente de conclusión"}`, infoMargin, infoWidth, regular, BODY_SIZE, BODY_GAP, false, 6);

  // Baja un poco más el bloque del inciso A).
  infoY -= 10;
  sectionHeading("A) DATOS DEL CENTRO DE TRABAJO VERIFICADO");
  // Separación extra entre el encabezado A) y el primer campo numerado.
  infoY -= 18;
  const field = (label: string, value: string) => {
    const size = BODY_SIZE;
    const lineStep = BODY_GAP;
    const normalizedValue = normalizeDynamicText(value);
    const labelWidth = bold.widthOfTextAtSize(label, size);
    const valueX = infoMargin + labelWidth + 5;
    const firstLineWidth = infoMargin + infoWidth - valueX;
    const valueWords = normalizedValue.split(/\s+/);
    const valueLines: string[] = [];
    let valueLine = "";
    for (const word of valueWords) {
      const candidate = valueLine ? `${valueLine} ${word}` : word;
      const availableWidth = valueLines.length === 0 ? firstLineWidth : infoWidth - 15;
      if (regular.widthOfTextAtSize(candidate, size) > availableWidth && valueLine) {
        valueLines.push(valueLine);
        valueLine = word;
      } else valueLine = candidate;
    }
    if (valueLine) valueLines.push(valueLine);
    ensureInfoSpace(Math.max(1, valueLines.length) * lineStep + 8);
    infoPage.drawText(label, { x: infoMargin, y: infoY, size, font: bold, color: dynamicBlack });
    valueLines.forEach((line, index) => infoPage.drawText(line, {
      x: index === 0 ? valueX : infoMargin + 15,
      y: infoY - index * lineStep,
      size,
      font: regular,
      color: infoInk,
    }));
    infoY -= Math.max(1, valueLines.length) * lineStep;
    infoY -= 8;
  };
  field("1. Nombre, denominación o razón social:", input.companyName.trim());
  field("2. Domicilio:", input.companyAddress);
  field("3. Actividad principal:", input.activityMain);

  sectionHeading("B) OBJETIVO DEL REPORTE EN CUMPLIMIENTO CON LA NOM-035-STPS");
  // Separación extra entre el encabezado B) y su párrafo.
  infoY -= 12;
  infoWrap(
    "El presente reporte técnico tiene como objetivo fundamental establecer el diagnóstico integral de los factores de riesgo psicosocial en el centro de trabajo, en estricto apego a los numerales 7.1, 7.2 y 8.1 de la Norma Oficial Mexicana NOM-035-STPS. Se busca identificar las condiciones organizacionales que pueden afectar la salud mental y el bienestar de los colaboradores, promoviendo con ello un entorno laboral favorable y previniendo actos de violencia laboral, tal como lo mandata la Ley Federal del Trabajo en sus artículos relativos al trabajo digno y decente.",
    infoMargin, infoWidth, regular, BODY_SIZE, BODY_SIZE * 1.5, true, PARA_AFTER,
  );
  sectionHeading("C) ACTIVIDAD PRINCIPAL");
  // Separación ligera entre el encabezado C) y su contenido.
  infoY -= 8;
  infoWrap(normalizeDynamicText(input.activityMain), infoMargin, infoWidth, regular, BODY_SIZE, BODY_GAP, false, PARA_AFTER, infoInk);

  // Página 4: método y criterios NOM-035.
  let methodPage = doc.addPage([612, 792]);
  sectionStartPage.D = doc.getPageCount();
  const methodMargin = 56.7;
  const methodWidth = 612 - methodMargin * 2;
  const methodInk = rgb(0.15, 0.15, 0.17);
  let methodY = PAGE_TOP;
  const nextMethodPage = () => {
    methodPage = doc.addPage([612, 792]);
    methodY = PAGE_TOP;
  };
  const ensureMethodSpace = (height: number) => {
    if (methodY - height < PAGE_BOTTOM) nextMethodPage();
  };
  const wrapMethod = (text: string, font: PDFFont, size: number, maxWidth: number) => {
    const lines: string[] = [];
    for (const paragraph of text.split(/\r?\n/)) {
      let line = "";
      for (const word of paragraph.split(/\s+/).filter(Boolean)) {
        const next = line ? `${line} ${word}` : word;
        if (font.widthOfTextAtSize(next, size) > maxWidth && line) {
          lines.push(line);
          line = word;
        } else line = next;
      }
      if (line) lines.push(line);
    }
    return lines;
  };
  const methodParagraph = (text: string, options: { x?: number; width?: number; size?: number; font?: PDFFont; gap?: number; justify?: boolean; keepWithHeading?: number; after?: number } = {}) => {
    const x = options.x ?? methodMargin;
    const maxWidth = options.width ?? methodWidth;
    const size = options.size ?? BODY_SIZE;
    const font = options.font ?? regular;
    // Mismo interlineado 1.5 que el párrafo del inciso B).
    const gap = options.gap ?? size * 1.5;
    const lines = wrapMethod(text, font, size, maxWidth);
    if (options.keepWithHeading) ensureMethodSpace(options.keepWithHeading + Math.min(lines.length, 3) * gap);
    lines.forEach((line, index) => {
      ensureMethodSpace(gap);
      const words = line.split(" ");
      if (options.justify && index < lines.length - 1 && words.length > 1) {
        const wordsWidth = words.reduce((total, word) => total + font.widthOfTextAtSize(word, size), 0);
        const wordGap = (maxWidth - wordsWidth) / (words.length - 1);
        let currentX = x;
        for (const word of words) {
          methodPage.drawText(word, { x: currentX, y: methodY, size, font, color: methodInk });
          currentX += font.widthOfTextAtSize(word, size) + wordGap;
        }
      } else methodPage.drawText(line, { x, y: methodY, size, font, color: methodInk });
      methodY -= gap;
    });
    methodY -= options.after ?? 8;
  };
  const methodHeading = (text: string, size = 12) => {
    ensureMethodSpace(size + 17 + BODY_GAP * 3);
    methodY -= 14;
    methodPage.drawText(text, { x: methodMargin, y: methodY, size, font: bold, color: blue });
    methodY -= 16;
  };
  methodPage.drawText("D) MÉTODO UTILIZADO: CONFORME AL NUMERAL 7.4 DE LA NOM-035-STPS", {
    x: methodMargin, y: methodY, size: 12, font: bold, color: blue,
  });
  methodY -= 26;
  ensureMethodSpace(BODY_SIZE + BODY_GAP * 4);
  methodPage.drawText("1. Identificación de Acontecimientos Traumáticos Severos (Numeral 5.5)", {
    x: methodMargin, y: methodY, size: BODY_SIZE, font: bold, color: methodInk,
  });
  methodY -= BODY_GAP + 4;
  const guide1Surveyed = Math.max(input.guide1Surveyed, input.guide1Completed);
  const guide1Pct = guide1Surveyed > 0
    ? ((input.guide1Completed / guide1Surveyed) * 100).toFixed(1).replace(".", ",")
    : "0,0";
  const companyLabel = normalizeDynamicText(input.companyName);
  methodParagraph(
    `Para identificar a los trabajadores del centro de trabajo ${companyLabel} que fueron sujetos a acontecimientos traumáticos severos durante o con motivo del trabajo, se aplicó el cuestionario de la Guía de Referencia I a ${guide1Pct}% de los encuestados (${input.guide1Completed} de ${guide1Surveyed} encuestados), en cumplimiento con los numerales 5.5 y 10.2 de la NOM-035-STPS.`,
    { justify: true },
  );
  methodY -= 6;
  ensureMethodSpace(BODY_SIZE + BODY_GAP * 4);
  methodPage.drawText("2. Identificación y Análisis de Factores de Riesgo Psicosocial (Numeral 7.1)", {
    x: methodMargin, y: methodY, size: BODY_SIZE, font: bold, color: methodInk,
  });
  methodY -= BODY_GAP + 4;
  const guideLabel = input.riskGuide === "nom035_guia3" ? "Guía de Referencia III" : input.riskGuide === "nom035_guia2" ? "Guía de Referencia II" : null;
  const guideScope = input.riskGuide === "nom035_guia3"
    ? "y la evaluación del entorno organizacional"
    : "";
  const guideDescription = input.riskGuide === "nom035_guia3"
    ? "para centros de trabajo con más de 50 trabajadores"
    : input.riskGuide === "nom035_guia2"
      ? "para centros de trabajo de 16 a 50 trabajadores"
      : "no asignada para este centro de trabajo";
  const riskMethodText = guideLabel
    ? `Para determinar los niveles de riesgo psicosocial ${guideScope} del centro de trabajo ${companyLabel}, se aplicó la metodología de cuestionarios estandarizados contemplada en la ${guideLabel} de la NOM-035-STPS (${guideDescription}). Este análisis permite una segmentación precisa por categorías y dominios, facilitando la identificación de focos rojos que requieren intervención inmediata por parte de la comisión de seguridad e higiene o el departamento de capital humano.`
    : `Por el tamaño registrado del centro de trabajo no se asignó una guía para la determinación de niveles de riesgo psicosocial mediante las Guías II o III. En este periodo se considera la información disponible de la Guía de Referencia I.`;
  methodParagraph(riskMethodText, { justify: true });

  methodHeading("Cálculo de la muestra obtenida según la NOM-035-STPS");
  // Mismo total de encuestados que Guía I (población del centro en la evaluación).
  const populationN = guide1Surveyed;
  if (input.riskGuide === "nom035_guia3") {
    methodParagraph("• Fórmula aplicada (numeral 7.1): n = 0.9604 x N / [0.0025 x (N - 1) + 0.9604]");
    methodParagraph(`• Total de trabajadores del centro de trabajo (N): ${populationN}`);
    const sampleDescription = input.guide3SamplingMode === "sample" ? " (muestra representativa seleccionada)" : " (censo)";
    methodParagraph(`• Tamaño de muestra calculado (n): ${input.riskSampleSize}${sampleDescription}`);
    methodParagraph(`• Total de evaluaciones completadas en este reporte: ${input.riskEvaluationsCompleted}`);
  } else if (input.riskGuide === "nom035_guia2") {
    methodParagraph(`• Población evaluada mediante Guía II: ${populationN} encuestados. Total de evaluaciones completadas: ${input.riskEvaluationsCompleted}. La Guía II se aplica en modalidad censal para centros de trabajo de 16 a 50 trabajadores.`, { justify: true });
  } else {
    methodParagraph(`• Total de trabajadores del centro de trabajo (N): ${populationN}. Evaluaciones completadas de Guía II o III: 0.`);
  }

  if (input.riskGuide) {
    // Tabla de criterios sola en hoja: de Muy Alto → Nulo, sin columna de puntaje.
    nextMethodPage();
    {
      const criteriaTitle = "CRITERIOS PARA LA TOMA DE ACCIONES";
      const criteriaTitleSize = 12;
      methodPage.drawText(criteriaTitle, {
        x: methodMargin + (methodWidth - bold.widthOfTextAtSize(criteriaTitle, criteriaTitleSize)) / 2,
        y: methodY,
        size: criteriaTitleSize,
        font: bold,
        color: blue,
      });
      methodY -= 28;
    }
    const levels: RiskLevel[] = ["muy_alto", "alto", "medio", "bajo", "nulo"];
    const tableX = methodMargin;
    const tableWidth = methodWidth;
    const labelWidth = 130;
    const actionPad = 12;
    const actionX = tableX + labelWidth + actionPad;
    const actionWidth = tableWidth - labelWidth - actionPad;
    const headerHeight = 28;
    const levelSize = 11;
    const actionSize = 11;
    const actionLineGap = 14;
    const headerY = methodY;
    methodPage.drawRectangle({ x: tableX, y: headerY - headerHeight, width: labelWidth, height: headerHeight, color: methodInk });
    methodPage.drawRectangle({ x: tableX + labelWidth, y: headerY - headerHeight, width: tableWidth - labelWidth, height: headerHeight, color: methodInk });
    {
      const nivelHeader = "NIVEL";
      const accionHeader = "CRITERIO DE ACCIÓN";
      const headerSize = 11;
      methodPage.drawText(nivelHeader, {
        x: tableX + (labelWidth - bold.widthOfTextAtSize(nivelHeader, headerSize)) / 2,
        y: headerY - 18,
        size: headerSize,
        font: bold,
        color: white,
      });
      methodPage.drawText(accionHeader, {
        x: tableX + labelWidth + ((tableWidth - labelWidth) - bold.widthOfTextAtSize(accionHeader, headerSize)) / 2,
        y: headerY - 18,
        size: headerSize,
        font: bold,
        color: white,
      });
    }
    methodY -= headerHeight;
    levels.forEach((level, index) => {
      const actionLines = wrapMethod(RISK_LEVEL_ACTION[level], regular, actionSize, actionWidth - 10);
      const rowHeight = Math.max(72, actionLines.length * actionLineGap + 24);
      const rowBottom = methodY - rowHeight;
      const zebra = index % 2 ? rgb(0.96, 0.96, 0.97) : white;
      methodPage.drawRectangle({ x: tableX, y: rowBottom, width: labelWidth, height: rowHeight, color: RISK[level] });
      methodPage.drawRectangle({
        x: tableX + labelWidth, y: rowBottom, width: tableWidth - labelWidth, height: rowHeight,
        color: zebra, borderColor: rgb(0.82, 0.83, 0.85), borderWidth: 0.5,
      });
      const levelLabel = REPORT_RISK_LABEL[level];
      methodPage.drawText(levelLabel, {
        x: tableX + (labelWidth - bold.widthOfTextAtSize(levelLabel, levelSize)) / 2,
        y: rowBottom + (rowHeight - levelSize) / 2,
        size: levelSize, font: bold, color: white,
      });
      const textBlockHeight = actionLines.length * actionLineGap;
      const actionTextWidth = actionWidth - 10;
      let actionY = rowBottom + (rowHeight + textBlockHeight) / 2 - actionSize;
      actionLines.forEach((line, lineIndex) => {
        const words = line.split(" ").filter(Boolean);
        const isLast = lineIndex === actionLines.length - 1;
        if (!isLast && words.length > 1) {
          const wordsWidth = words.reduce((total, word) => total + regular.widthOfTextAtSize(word, actionSize), 0);
          const wordGap = (actionTextWidth - wordsWidth) / (words.length - 1);
          let currentX = actionX;
          for (const word of words) {
            methodPage.drawText(word, { x: currentX, y: actionY, size: actionSize, font: regular, color: methodInk });
            currentX += regular.widthOfTextAtSize(word, actionSize) + wordGap;
          }
        } else {
          methodPage.drawText(line, { x: actionX, y: actionY, size: actionSize, font: regular, color: methodInk });
        }
        actionY -= actionLineGap;
      });
      methodY = rowBottom;
    });
  }

  // Página 5: resumen ejecutivo y distribución general de resultados.
  let resultsPage = doc.addPage([612, 792]);
  sectionStartPage.E = doc.getPageCount();
  const resultsMargin = 56.7;
  const resultsWidth = 612 - resultsMargin * 2;
  const resultsInk = rgb(0.15, 0.15, 0.17);
  let resultsY = PAGE_TOP;
  const nextResultsPage = () => {
    resultsPage = doc.addPage([612, 792]);
    resultsY = PAGE_TOP;
  };
  const ensureResultsSpace = (height: number) => {
    if (resultsY - height < PAGE_BOTTOM) nextResultsPage();
  };
  const wrapResults = (text: string, font: PDFFont, size: number, maxWidth: number) => {
    const lines: string[] = [];
    for (const paragraph of text.split(/\r?\n/)) {
      let line = "";
      for (const word of paragraph.split(/\s+/).filter(Boolean)) {
        const next = line ? `${line} ${word}` : word;
        if (font.widthOfTextAtSize(next, size) > maxWidth && line) {
          lines.push(line);
          line = word;
        } else line = next;
      }
      if (line) lines.push(line);
    }
    return lines;
  };
  const resultParagraph = (text: string, options: { size?: number; font?: PDFFont; lineGap?: number; color?: ReturnType<typeof rgb>; justify?: boolean; x?: number; width?: number; after?: number } = {}) => {
    const font = options.font ?? regular;
    const size = options.size ?? BODY_SIZE;
    const maxWidth = options.width ?? resultsWidth;
    const x = options.x ?? resultsMargin;
    // Interlineado 1.5 (mismo criterio del inciso B / página de método).
    const lineGap = options.lineGap ?? size * 1.5;
    const color = options.color ?? resultsInk;
    const lines = wrapResults(text, font, size, maxWidth);
    lines.forEach((line, index) => {
      ensureResultsSpace(lineGap);
      const words = line.split(" ");
      if (options.justify && index < lines.length - 1 && words.length > 1) {
        const wordsWidth = words.reduce((total, word) => total + font.widthOfTextAtSize(word, size), 0);
        const wordGap = (maxWidth - wordsWidth) / (words.length - 1);
        let currentX = x;
        for (const word of words) {
          resultsPage.drawText(word, { x: currentX, y: resultsY, size, font, color });
          currentX += font.widthOfTextAtSize(word, size) + wordGap;
        }
      } else resultsPage.drawText(line, { x, y: resultsY, size, font, color });
      resultsY -= lineGap;
    });
    resultsY -= options.after ?? 8;
  };
  resultsPage.drawText("E) RESULTADOS OBTENIDOS DE LA DETERMINACIÓN DE LOS NIVELES DE RIESGO", {
    x: resultsMargin, y: resultsY, size: 12, font: bold, color: blue,
  });
  resultsY -= 44;
  ensureResultsSpace(12 + BODY_GAP * 4);
  resultsPage.drawText("RESUMEN EJECUTIVO", { x: resultsMargin, y: resultsY, size: 12, font: bold, color: blue });
  resultsY -= 17;

  const resultData = input.executiveResults;
  const guideName = input.riskGuide === "nom035_guia3" ? "Guía de Referencia III" : input.riskGuide === "nom035_guia2" ? "Guía de Referencia II" : null;
  const percent = (count: number, total: number) => total > 0 ? `${((count / total) * 100).toFixed(1)}%` : "0.0%";
  const affectedCount = resultData.levels.medio + resultData.levels.alto + resultData.levels.muy_alto;
  const globalLevelLabel = resultData.globalLevel
    ? REPORT_RISK_LABEL[resultData.globalLevel]
    : "Sin resultado";
  const averageScoreLabel = resultData.averageScore?.toFixed(1) ?? "Sin resultado";
  const levelShare = (level: RiskLevel) =>
    `${percent(resultData.levels[level], resultData.evaluations)}/${resultData.levels[level]} personas`;
  // Solo se listan MEDIO / ALTO / MUY ALTO cuando hay personas en ese nivel.
  const affectedLevelParts = (["medio", "alto", "muy_alto"] as const)
    .filter(level => resultData.levels[level] > 0)
    .map(level => `${REPORT_RISK_LABEL[level]} (${levelShare(level)})`);
  const affectedLevelsText = affectedLevelParts.length === 0
    ? "sin casos en niveles MEDIO, ALTO o MUY ALTO"
    : affectedLevelParts.length === 1
      ? `en riesgo ${affectedLevelParts[0]}`
      : `en riesgo ${affectedLevelParts.slice(0, -1).join(", ")} y ${affectedLevelParts[affectedLevelParts.length - 1]}`;
  resultParagraph(
    `De acuerdo con los datos recopilados bajo los lineamientos de la norma NOM-035-STPS (${guideName ?? "Guía de Referencia no asignada"}), se ha identificado que el centro de trabajo presenta un nivel de riesgo global ${globalLevelLabel}. Se determinó que el ${percent(affectedCount, resultData.evaluations)}/${affectedCount} personas de la plantilla evaluada presenta afectación clasificada ${affectedLevelsText}. Asimismo, se detectó que el ${percent(resultData.clinicalCount, resultData.guide1Evaluated)}/${resultData.clinicalCount} personas de los colaboradores requiere atención por Eventos Traumáticos Severos (Guía I) y el ${percent(resultData.violenceCount, resultData.evaluations)}/${resultData.violenceCount} personas reporta casos relacionados con Violencia Laboral. Conforme a las disposiciones de la norma, obliga a la organización a implementar medidas preventivas y acciones de control diseñadas para mitigar los factores de riesgo detectados y promover un entorno organizacional favorable mediante un Programa de Intervención.`,
    { justify: true },
  );
  resultsY -= 10;
  // Etiquetas (terminan en ":") en negritas; valores dinámicos en regular sin resaltar.
  const bullet = (label: string, value: string, size = BODY_SIZE) => {
    const textX = resultsMargin + 16;
    const maxWidth = resultsWidth - 16;
    const lineGap = size * 1.5;
    const labelText = label.endsWith(" ") ? label : `${label} `;
    const labelWidth = bold.widthOfTextAtSize(labelText, size);
    ensureResultsSpace(lineGap * 2);
    resultsPage.drawText("•", { x: resultsMargin + 3, y: resultsY, size, font: bold, color: resultsInk });
    const firstLineWidth = maxWidth - labelWidth;
    const valueWords = value.split(/\s+/).filter(Boolean);
    const lines: string[] = [];
    let current = "";
    for (const word of valueWords) {
      const candidate = current ? `${current} ${word}` : word;
      const available = lines.length === 0 ? firstLineWidth : maxWidth;
      if (regular.widthOfTextAtSize(candidate, size) > available && current) {
        lines.push(current);
        current = word;
      } else current = candidate;
    }
    if (current || !valueWords.length) lines.push(current);
    const drawJustified = (text: string, x: number, width: number, isLast: boolean) => {
      const words = text.split(" ").filter(Boolean);
      if (!isLast && words.length > 1) {
        const wordsWidth = words.reduce((total, word) => total + regular.widthOfTextAtSize(word, size), 0);
        const wordGap = (width - wordsWidth) / (words.length - 1);
        let currentX = x;
        for (const word of words) {
          resultsPage.drawText(word, { x: currentX, y: resultsY, size, font: regular, color: resultsInk });
          currentX += regular.widthOfTextAtSize(word, size) + wordGap;
        }
      } else if (text) {
        resultsPage.drawText(text, { x, y: resultsY, size, font: regular, color: resultsInk });
      }
    };
    lines.forEach((line, index) => {
      ensureResultsSpace(lineGap);
      if (index === 0) {
        resultsPage.drawText(labelText, { x: textX, y: resultsY, size, font: bold, color: dynamicBlack });
        drawJustified(line, textX + labelWidth, firstLineWidth, index === lines.length - 1);
      } else {
        drawJustified(line, textX, maxWidth, index === lines.length - 1);
      }
      resultsY -= lineGap;
    });
    resultsY -= 10;
  };
  const appliedGuideLabel = guideName ?? "Guía de Referencia no asignada";
  bullet(`Nivel de Riesgo (${appliedGuideLabel}):`, globalLevelLabel);
  bullet("Puntaje Promedio:", averageScoreLabel);
  bullet(
    "Necesidad de acción:",
    resultData.globalLevel ? RISK_LEVEL_ACTION[resultData.globalLevel] : "Sin resultado disponible",
  );
  bullet(
    "Presencia de Violencia Laboral:",
    `Se detectó que el ${percent(resultData.violenceCount, resultData.evaluations)}/${resultData.violenceCount} personas reporta indicios de violencia laboral, hostigamiento o acoso, requiriendo intervención protocolaria inmediata.`,
  );
  bullet(
    "Presencia de Eventos Traumáticos Severos (Guía I):",
    `Se identificó que el ${percent(resultData.clinicalCount, resultData.guide1Evaluated)}/${resultData.clinicalCount} personas requiere valoración clínica por haber presenciado o sufrido acontecimientos traumáticos severos.`,
  );
  if (resultData.globalLevel && ["medio", "alto", "muy_alto"].includes(resultData.globalLevel)) {
    resultsY -= 4;
    resultParagraph("Conforme a las disposiciones de la norma, este resultado obliga a la organización a Implementar medidas preventivas y acciones de control diseñadas para mitigar los factores de riesgo detectados y promover un entorno organizacional favorable mediante un Programa de Intervención técnica.", { justify: true });
  }

  // Resumen de resultados globales en hoja propia.
  nextResultsPage();
  {
    const summaryTitle = "RESUMEN DE RESULTADOS GLOBALES";
    const summaryTitleSize = 12;
    resultsPage.drawText(summaryTitle, {
      x: resultsMargin + (resultsWidth - bold.widthOfTextAtSize(summaryTitle, summaryTitleSize)) / 2,
      y: resultsY,
      size: summaryTitleSize,
      font: bold,
      color: blue,
    });
  }
  resultsY -= 18;
  const riskLevels: RiskLevel[] = ["nulo", "bajo", "medio", "alto", "muy_alto"];
  // Tipografía más grande; padding interno moderado en celdas; aire entre títulos/tablas aparte.
  const tableTextSize = 9.5;
  const tableCellPad = 6;
  const tableHeaderHeight = tableTextSize + tableCellPad;
  const tableRowHeight = tableTextSize + tableCellPad;
  ensureResultsSpace(tableHeaderHeight + tableRowHeight * riskLevels.length);
  resultsPage.drawRectangle({ x: resultsMargin, y: resultsY - tableHeaderHeight, width: resultsWidth, height: tableHeaderHeight, color: resultsInk });
  const tableCols = [resultsMargin, resultsMargin + 191, resultsMargin + 326];
  {
    const headerSize = tableTextSize;
    const colWidths = [191, tableCols[2] - tableCols[1], resultsMargin + resultsWidth - tableCols[2]];
    const headers = ["NIVEL DE RIESGO", "EVALUACIONES", "PORCENTAJE"] as const;
    headers.forEach((label, index) => {
      const colX = tableCols[index];
      const colW = colWidths[index];
      resultsPage.drawText(label, {
        x: colX + (colW - bold.widthOfTextAtSize(label, headerSize)) / 2,
        y: resultsY - tableHeaderHeight + (tableHeaderHeight - headerSize) / 2,
        size: headerSize,
        font: bold,
        color: white,
      });
    });
  }
  resultsY -= tableHeaderHeight;
  const summaryColWidths = [191, tableCols[2] - tableCols[1], resultsMargin + resultsWidth - tableCols[2]];
  riskLevels.forEach((level, index) => {
    ensureResultsSpace(tableRowHeight);
    const rowY = resultsY - tableRowHeight;
    resultsPage.drawRectangle({ x: resultsMargin, y: rowY, width: resultsWidth, height: tableRowHeight, color: index % 2 ? rgb(0.97, 0.97, 0.98) : white, borderColor: rgb(0.84, 0.85, 0.88), borderWidth: 0.4 });
    resultsPage.drawRectangle({ x: resultsMargin, y: rowY, width: summaryColWidths[0], height: tableRowHeight, color: RISK[level] });
    const levelLabel = REPORT_RISK_LABEL[level];
    resultsPage.drawText(levelLabel, {
      x: tableCols[0] + (summaryColWidths[0] - bold.widthOfTextAtSize(levelLabel, tableTextSize)) / 2,
      y: rowY + (tableRowHeight - tableTextSize) / 2,
      size: tableTextSize,
      font: bold,
      color: white,
    });
    const evaluationsText = String(resultData.levels[level]);
    resultsPage.drawText(evaluationsText, {
      x: tableCols[1] + (summaryColWidths[1] - regular.widthOfTextAtSize(evaluationsText, tableTextSize)) / 2,
      y: rowY + (tableRowHeight - tableTextSize) / 2,
      size: tableTextSize,
      font: regular,
      color: resultsInk,
    });
    const percentText = percent(resultData.levels[level], resultData.evaluations);
    resultsPage.drawText(percentText, {
      x: tableCols[2] + (summaryColWidths[2] - regular.widthOfTextAtSize(percentText, tableTextSize)) / 2,
      y: rowY + (tableRowHeight - tableTextSize) / 2,
      size: tableTextSize,
      font: regular,
      color: resultsInk,
    });
    resultsY = rowY;
  });
  resultsY -= 20;

  // Distribuciones por categoría y dominio: continúan en la misma hoja del resumen global.
  let distributionPage = resultsPage;
  const distributionMargin = resultsMargin;
  const distributionWidth = resultsWidth;
  const distributionInk = resultsInk;
  let distributionY = resultsY;
  const nextDistributionPage = () => {
    distributionPage = doc.addPage([612, 792]);
    resultsPage = distributionPage;
    distributionY = PAGE_TOP;
  };
  const ensureDistributionSpace = (height: number) => {
    if (distributionY - height < PAGE_BOTTOM) nextDistributionPage();
  };
  const distributionHeading = (text: string) => {
    ensureDistributionSpace(12 + 18 + BODY_GAP * 2);
    distributionY -= 12;
    const headingSize = 12;
    distributionPage.drawText(text, {
      x: distributionMargin + (distributionWidth - bold.widthOfTextAtSize(text, headingSize)) / 2,
      y: distributionY,
      size: headingSize,
      font: bold,
      color: blue,
    });
    distributionY -= 16;
  };
  const distributionData = input.riskDistributions;
  distributionHeading("DISTRIBUCIÓN DE RIESGOS POR CATEGORÍA");

  const drawDistributionTable = (title: string, rows: { name: string; levels: Record<RiskLevel, number> }[]) => {
    const levels: RiskLevel[] = ["nulo", "bajo", "medio", "alto", "muy_alto"];
    // Mismo tamaño tipográfico; padding interno moderado.
    const nameWidth = 148;
    const levelWidth = (distributionWidth - nameWidth) / levels.length;
    const headerHeight = tableTextSize + tableCellPad;
    const nameSize = tableTextSize;
    const cellSize = tableTextSize;
    const nameLineGap = nameSize + 1;
    ensureDistributionSpace(headerHeight + 16);
    distributionPage.drawRectangle({ x: distributionMargin, y: distributionY - headerHeight, width: nameWidth, height: headerHeight, color: distributionInk });
    {
      const titleSize = tableTextSize;
      distributionPage.drawText(title, {
        x: distributionMargin + (nameWidth - bold.widthOfTextAtSize(title, titleSize)) / 2,
        y: distributionY - headerHeight + (headerHeight - titleSize) / 2,
        size: titleSize,
        font: bold,
        color: white,
      });
    }
    levels.forEach((level, index) => {
      const x = distributionMargin + nameWidth + index * levelWidth;
      distributionPage.drawRectangle({ x, y: distributionY - headerHeight, width: levelWidth, height: headerHeight, color: RISK[level] });
      const headerLabel = REPORT_RISK_LABEL[level];
      const headerSize = headerLabel.length > 8 ? tableTextSize - 1 : tableTextSize;
      const labelWidth = bold.widthOfTextAtSize(headerLabel, headerSize);
      distributionPage.drawText(headerLabel, {
        x: x + (levelWidth - labelWidth) / 2,
        y: distributionY - headerHeight + (headerHeight - headerSize) / 2,
        size: headerSize,
        font: bold,
        color: white,
      });
    });
    distributionY -= headerHeight;
    rows.forEach((row, rowIndex) => {
      const nameLines = wrapResults(normalizeDynamicText(row.name), regular, nameSize, nameWidth - 6).slice(0, 2);
      const rowHeight = Math.max(tableTextSize + tableCellPad, nameLines.length * nameLineGap + tableCellPad);
      ensureDistributionSpace(rowHeight);
      const rowBottom = distributionY - rowHeight;
      distributionPage.drawRectangle({ x: distributionMargin, y: rowBottom, width: nameWidth, height: rowHeight, color: rowIndex % 2 ? rgb(0.97, 0.97, 0.98) : white, borderColor: rgb(0.84, 0.85, 0.88), borderWidth: 0.35 });
      const nameBlockHeight = nameLines.length * nameLineGap;
      const nameStartY = rowBottom + (rowHeight + nameBlockHeight) / 2 - nameLineGap;
      nameLines.forEach((line, lineIndex) => distributionPage.drawText(line, {
        x: distributionMargin + 5,
        y: nameStartY - lineIndex * nameLineGap,
        size: nameSize,
        font: regular,
        color: distributionInk,
      }));
      levels.forEach((level, index) => {
        const x = distributionMargin + nameWidth + index * levelWidth;
        const cellWidth = levelWidth;
        const cellColor = rowIndex % 2 ? rgb(0.97, 0.97, 0.98) : white;
        distributionPage.drawRectangle({ x, y: rowBottom, width: cellWidth, height: rowHeight, color: cellColor, borderColor: rgb(0.84, 0.85, 0.88), borderWidth: 0.35 });
        const cellText = `${row.levels[level]} (${percent(row.levels[level], resultData.evaluations)})`;
        let drawSize = cellSize;
        if (regular.widthOfTextAtSize(cellText, drawSize) > cellWidth - 2) drawSize = Math.max(7.5, cellSize - 1.2);
        const cellTextWidth = regular.widthOfTextAtSize(cellText, drawSize);
        distributionPage.drawText(cellText, {
          x: x + (cellWidth - cellTextWidth) / 2,
          y: rowBottom + (rowHeight - drawSize) / 2,
          size: drawSize,
          font: regular,
          color: distributionInk,
        });
      });
      distributionY = rowBottom;
    });
    distributionY -= 4;
  };
  drawDistributionTable("CATEGORÍA", distributionData.categories);

  distributionY -= 18;
  distributionHeading("DISTRIBUCIÓN DE RIESGOS POR DOMINIO");
  drawDistributionTable("DOMINIO", distributionData.domains);

  // Página 7: jerarquía de resultados en el orden oficial categoría → dominio → dimensión.
  const hierarchyPage = doc.addPage([612, 792]);
  const hierarchyMargin = 56.7;
  const hierarchyWidth = 612 - hierarchyMargin * 2;
  {
    const hierarchyTitle = "ANÁLISIS JERÁRQUICO DE RIESGOS";
    const hierarchyTitleSize = 12;
    hierarchyPage.drawText(hierarchyTitle, {
      x: hierarchyMargin + (hierarchyWidth - bold.widthOfTextAtSize(hierarchyTitle, hierarchyTitleSize)) / 2,
      y: PAGE_TOP,
      size: hierarchyTitleSize,
      font: bold,
      color: blue,
    });
  }
  const hierarchyRows = input.riskHierarchy;
  const hierarchyHeaderY = 716;
  const hierarchyColumnWidths = [292, 100, 48, hierarchyWidth - 440];
  const hierarchyColumns = [
    hierarchyMargin,
    hierarchyMargin + hierarchyColumnWidths[0],
    hierarchyMargin + hierarchyColumnWidths[0] + hierarchyColumnWidths[1],
    hierarchyMargin + hierarchyColumnWidths[0] + hierarchyColumnWidths[1] + hierarchyColumnWidths[2],
  ];
  const hierarchyHeaderHeight = 23;
  const hierarchyHeaders = ["CATEGORÍA / DOMINIO / DIMENSIÓN", "Ítems", "Puntos", "Nivel"];
  hierarchyHeaders.forEach((label, index) => {
    hierarchyPage.drawRectangle({
      x: hierarchyColumns[index], y: hierarchyHeaderY - hierarchyHeaderHeight,
      width: hierarchyColumnWidths[index], height: hierarchyHeaderHeight,
      color: distributionInk,
    });
    const headerSize = index === 0 ? 6.8 : 7;
    const headerWidth = bold.widthOfTextAtSize(label, headerSize);
    hierarchyPage.drawText(label, {
      x: index === 0
        ? hierarchyColumns[index] + 5
        : hierarchyColumns[index] + (hierarchyColumnWidths[index] - headerWidth) / 2,
      y: hierarchyHeaderY - 15,
      size: headerSize, font: bold, color: white,
    });
  });
  let hierarchyY = hierarchyHeaderY - hierarchyHeaderHeight;
  const hierarchyKindLabels = { category: "CATEGORÍA", domain: "DOMINIO", dimension: "DIMENSIÓN" };
  hierarchyRows.forEach((row, index) => {
    const name = normalizeDynamicText(row.name);
    const kind = hierarchyKindLabels[row.kind];
    const label = `${kind}: ${name}`;
    const rowHeight = row.kind === "category" ? 17 : row.kind === "domain" ? 15 : 14;
    const rowBottom = hierarchyY - rowHeight;
    const background = row.kind === "category" ? distributionInk : index % 2 ? rgb(0.98, 0.98, 0.99) : white;
    hierarchyPage.drawRectangle({ x: hierarchyMargin, y: rowBottom, width: hierarchyWidth, height: rowHeight, color: background, borderColor: rgb(0.84, 0.85, 0.88), borderWidth: 0.35 });
    const indent = row.kind === "category" ? 5 : row.kind === "domain" ? 11 : 19;
    const labelFont = regular;
    const labelSize = 6.5;
    hierarchyPage.drawText(label, {
      x: hierarchyColumns[0] + indent, y: rowBottom + (rowHeight - labelSize) / 2 + 1,
      size: labelSize, font: labelFont, color: row.kind === "category" ? white : distributionInk,
    });
    const itemsText = row.items?.length ? row.items.join(", ") : "—";
    const itemsWidth = regular.widthOfTextAtSize(itemsText, 6.5);
    hierarchyPage.drawText(itemsText, {
      x: hierarchyColumns[1] + (hierarchyColumnWidths[1] - itemsWidth) / 2,
      y: rowBottom + (rowHeight - 6.5) / 2 + 1, size: 6.5, font: regular, color: row.kind === "category" ? white : distributionInk,
    });
    const scoreText = row.averageScore.toFixed(1);
    const scoreWidth = regular.widthOfTextAtSize(scoreText, 6.5);
    hierarchyPage.drawText(scoreText, {
      x: hierarchyColumns[2] + (hierarchyColumnWidths[2] - scoreWidth) / 2,
      y: rowBottom + (rowHeight - 6.5) / 2 + 1, size: 6.5, font: regular, color: row.kind === "category" ? white : distributionInk,
    });
    const riskLabel = row.level ? REPORT_RISK_LABEL[row.level] : "Sin resultado";
    hierarchyPage.drawRectangle({
      x: hierarchyColumns[3], y: rowBottom, width: hierarchyColumnWidths[3], height: rowHeight,
      color: row.level ? RISK[row.level] : rgb(0.88, 0.88, 0.89),
    });
    const riskLabelWidth = bold.widthOfTextAtSize(riskLabel, 6.2);
    hierarchyPage.drawText(riskLabel, {
      x: hierarchyColumns[3] + (hierarchyColumnWidths[3] - riskLabelWidth) / 2,
      y: rowBottom + (rowHeight - 6.2) / 2 + 1,
      size: 6.2, font: bold, color: white,
    });
    hierarchyY = rowBottom;
  });

  // Página 8: tablero demográfico de Guía V, cruzado con los resultados generales.
  let demographicPage = doc.addPage([612, 792]);
  const demographicMargin = 72;
  const demographicWidth = 612 - demographicMargin * 2;
  let demographicY = PAGE_TOP;
  const addDemographicPage = () => {
    demographicPage = doc.addPage([612, 792]);
    demographicY = PAGE_TOP;
  };
  const ensureDemographicSpace = (height: number) => {
    if (demographicY - height < PAGE_BOTTOM) addDemographicPage();
  };
  const demographicParagraph = (text: string, options: { size?: number; gap?: number; font?: PDFFont; color?: ReturnType<typeof rgb>; justify?: boolean; after?: number } = {}) => {
    const size = options.size ?? BODY_SIZE;
    const gap = options.gap ?? BODY_GAP;
    const font = options.font ?? regular;
    const lines = wrapResults(text, font, size, demographicWidth);
    for (const [lineIndex, line] of lines.entries()) {
      ensureDemographicSpace(gap);
      const words = line.split(" ");
      if (options.justify && lineIndex < lines.length - 1 && words.length > 1) {
        const wordsWidth = words.reduce((total, word) => total + font.widthOfTextAtSize(word, size), 0);
        const wordGap = (demographicWidth - wordsWidth) / (words.length - 1);
        let currentX = demographicMargin;
        for (const word of words) {
          demographicPage.drawText(word, { x: currentX, y: demographicY, size, font, color: options.color ?? distributionInk });
          currentX += font.widthOfTextAtSize(word, size) + wordGap;
        }
      } else demographicPage.drawText(line, { x: demographicMargin, y: demographicY, size, font, color: options.color ?? distributionInk });
      demographicY -= gap;
    }
    demographicY -= options.after ?? 4;
  };
  {
    const demographicTitle = "TABLERO DEMOGRÁFICO - GUÍA V DE LA NOM-035-STPS";
    const demographicTitleSize = 12;
    demographicPage.drawText(demographicTitle, {
      x: demographicMargin + (demographicWidth - bold.widthOfTextAtSize(demographicTitle, demographicTitleSize)) / 2,
      y: demographicY,
      size: demographicTitleSize,
      font: bold,
      color: blue,
    });
  }
  demographicY -= 30;
  demographicParagraph(
    "Interpretación General Sociodemográfica: El análisis demográfico cruza los niveles de riesgo con las características de la población para identificar si el riesgo es generalizado o se concentra en grupos específicos y diseñar planes diferenciados.",
    { justify: true, after: 14, gap: BODY_SIZE * 1.5 },
  );

  // Gráficas de Guía V: barras apiladas de riesgo por variable demográfica (como el dashboard).
  const demographicRiskLevels: RiskLevel[] = ["nulo", "bajo", "medio", "alto", "muy_alto"];
  const demographicFieldOrder = [
    "sexo",
    "estado_civil",
    "nivel_estudios",
    "puesto",
    "departamento",
    "tipo_puesto",
    "tipo_contratacion",
    "tipo_personal",
    "tipo_jornada",
    "rotacion_turnos",
    "tiempo_puesto",
    "tiempo_experiencia",
  ];
  const demographicFieldRank = (field: { id?: string; name: string }) => {
    const id = (field.id ?? "").toLocaleLowerCase("es-MX");
    const byId = demographicFieldOrder.indexOf(id);
    if (byId >= 0) return byId;
    const name = field.name.toLocaleLowerCase("es-MX");
    const nameMatchers: [string, (value: string) => boolean][] = [
      ["sexo", value => value.includes("sexo")],
      ["estado_civil", value => value.includes("estado civil")],
      ["nivel_estudios", value => value.includes("estudios")],
      ["tipo_puesto", value => value.includes("tipo de puesto")],
      ["tipo_contratacion", value => value.includes("contratación") || value.includes("contratacion")],
      ["tipo_personal", value => value.includes("tipo de personal")],
      ["tipo_jornada", value => value.includes("jornada")],
      ["rotacion_turnos", value => value.includes("rotación") || value.includes("rotacion")],
      ["tiempo_puesto", value => value.includes("puesto actual")],
      ["tiempo_experiencia", value => value.includes("experiencia laboral")],
      ["departamento", value => value.includes("departamento")],
      ["puesto", value => value.includes("ocupación") || value.includes("ocupacion") || value.includes("profesión") || value.includes("profesion") || /^puesto\b/.test(value)],
    ];
    for (const [key, matches] of nameMatchers) {
      if (!matches(name)) continue;
      const rank = demographicFieldOrder.indexOf(key);
      if (rank >= 0) return rank;
    }
    return Number.POSITIVE_INFINITY;
  };
  const demographicFields = input.demographicSections
    .filter(field => field.groups.length && Number.isFinite(demographicFieldRank(field)))
    .sort((a, b) => demographicFieldRank(a) - demographicFieldRank(b));
  const barHeight = 14;
  // Columnas: barra | total | nivel | %, alineadas al margen derecho.
  const demographicRight = demographicMargin + demographicWidth;
  const percentColWidth = 44;
  const levelColWidth = 58;
  const totalColWidth = 32;
  const percentColX = demographicRight - percentColWidth;
  const levelColX = percentColX - levelColWidth;
  const totalColX = levelColX - totalColWidth;
  const barMaxWidth = totalColX - demographicMargin - 10;
  ensureDemographicSpace(28);
  {
    const legendSize = 8;
    const swatch = 10;
    const gapAfterSwatch = 4;
    const itemGap = 22;
    const legendItems = demographicRiskLevels.map(level => {
      const label = REPORT_RISK_LABEL[level];
      const labelWidth = regular.widthOfTextAtSize(label, legendSize);
      return { level, label, width: swatch + gapAfterSwatch + labelWidth };
    });
    const legendWidth = legendItems.reduce((sum, item, index) =>
      sum + item.width + (index < legendItems.length - 1 ? itemGap : 0), 0);
    let legendX = demographicMargin + (demographicWidth - legendWidth) / 2;
    for (const item of legendItems) {
      demographicPage.drawRectangle({
        x: legendX, y: demographicY - 2, width: swatch, height: swatch, color: RISK[item.level],
      });
      demographicPage.drawText(item.label, {
        x: legendX + swatch + gapAfterSwatch,
        y: demographicY,
        size: legendSize,
        font: regular,
        color: distributionInk,
      });
      legendX += item.width + itemGap;
    }
  }
  demographicY -= 36;

  if (!demographicFields.length) {
    demographicParagraph("Sin fichas demográficas registradas para el periodo evaluado.");
  }

  demographicFields.forEach((field, fieldIndex) => {
    const fieldTotal = field.groups.reduce((sum, group) => sum + group.evaluations, 0) || input.demographicEvaluations;
    ensureDemographicSpace(36 + field.groups.length * 36);
    {
      const chartTitle = normalizeDynamicText(field.name);
      const chartTitleSize = 11;
      demographicPage.drawText(chartTitle, {
        x: demographicMargin + (demographicWidth - bold.widthOfTextAtSize(chartTitle, chartTitleSize)) / 2,
        y: demographicY,
        size: chartTitleSize,
        font: bold,
        color: distributionInk,
      });
    }
    demographicY -= 18;
    demographicPage.drawText("Grupo", {
      x: demographicMargin, y: demographicY, size: 7.5, font: bold, color: muted,
    });
    const totalHeader = "Total";
    const levelHeader = "Nivel";
    const percentHeader = "%";
    demographicPage.drawText(totalHeader, {
      x: totalColX + totalColWidth - bold.widthOfTextAtSize(totalHeader, 7.5),
      y: demographicY,
      size: 7.5,
      font: bold,
      color: muted,
    });
    demographicPage.drawText(levelHeader, {
      x: levelColX + levelColWidth - bold.widthOfTextAtSize(levelHeader, 7.5),
      y: demographicY,
      size: 7.5,
      font: bold,
      color: muted,
    });
    demographicPage.drawText(percentHeader, {
      x: demographicRight - bold.widthOfTextAtSize(percentHeader, 7.5),
      y: demographicY,
      size: 7.5,
      font: bold,
      color: muted,
    });
    demographicY -= 14;

    for (const group of field.groups) {
      const groupTotal = Math.max(
        group.evaluations,
        demographicRiskLevels.reduce((sum, level) => sum + group.levels[level], 0),
      );
      const share = fieldTotal > 0 ? (group.evaluations / fieldTotal) * 100 : 0;
      ensureDemographicSpace(68);
      const groupLabel = normalizeDynamicText(group.name);
      const truncated = wrapResults(groupLabel, regular, 8.5, barMaxWidth - 8)[0] ?? groupLabel;
      demographicPage.drawText(truncated, {
        x: demographicMargin, y: demographicY, size: 8.5, font: regular, color: distributionInk,
      });
      const totalText = String(group.evaluations);
      const levelText = group.globalLevel
        ? REPORT_RISK_LABEL[group.globalLevel]
        : "—";
      const percentText = `${share.toFixed(1)}%`;
      demographicPage.drawText(totalText, {
        x: totalColX + totalColWidth - regular.widthOfTextAtSize(totalText, 8.5),
        y: demographicY,
        size: 8.5,
        font: regular,
        color: distributionInk,
      });
      demographicPage.drawText(levelText, {
        x: levelColX + levelColWidth - regular.widthOfTextAtSize(levelText, 7.5),
        y: demographicY,
        size: 7.5,
        font: regular,
        color: group.globalLevel ? RISK[group.globalLevel] : distributionInk,
      });
      demographicPage.drawText(percentText, {
        x: demographicRight - regular.widthOfTextAtSize(percentText, 8.5),
        y: demographicY,
        size: 8.5,
        font: regular,
        color: distributionInk,
      });
      demographicY -= 18;

      // Barra apilada 100% del grupo (nulo → muy alto).
      demographicPage.drawRectangle({
        x: demographicMargin, y: demographicY - 2, width: barMaxWidth, height: barHeight,
        color: rgb(0.94, 0.95, 0.96),
      });
      const barSegments: { level: RiskLevel; count: number; pct: number; x: number; width: number }[] = [];
      let barX = demographicMargin;
      for (const level of demographicRiskLevels) {
        const count = group.levels[level];
        if (!count || !groupTotal) continue;
        const width = Math.max(1.5, (count / groupTotal) * barMaxWidth);
        demographicPage.drawRectangle({
          x: barX, y: demographicY - 2, width, height: barHeight, color: RISK[level],
        });
        barSegments.push({
          level,
          count,
          pct: (count / groupTotal) * 100,
          x: barX,
          width,
        });
        barX += width;
      }
      demographicY -= barHeight + 6;

      // Personas y % debajo de cada color de la barra.
      const segmentLabelSize = 6.5;
      for (const segment of barSegments) {
        const peopleText = `${segment.count}`;
        const pctText = `${segment.pct.toFixed(1)}%`;
        const peopleWidth = regular.widthOfTextAtSize(peopleText, segmentLabelSize);
        const pctWidth = regular.widthOfTextAtSize(pctText, segmentLabelSize);
        demographicPage.drawText(peopleText, {
          x: segment.x + Math.max(0, (segment.width - peopleWidth) / 2),
          y: demographicY,
          size: segmentLabelSize,
          font: regular,
          color: distributionInk,
        });
        demographicPage.drawText(pctText, {
          x: segment.x + Math.max(0, (segment.width - pctWidth) / 2),
          y: demographicY - 9,
          size: segmentLabelSize,
          font: regular,
          color: muted,
        });
      }
      demographicY -= 32;
    }

    if (fieldIndex < demographicFields.length - 1) {
      demographicY -= 6;
      ensureDemographicSpace(16);
      demographicPage.drawLine({
        start: { x: demographicMargin, y: demographicY },
        end: { x: demographicMargin + demographicWidth, y: demographicY },
        thickness: 0.6,
        color: rgb(0.78, 0.8, 0.84),
      });
      demographicY -= 16;
    } else {
      demographicY -= 10;
    }
  });

  // Página 9: apartado F del informe normativo; se mantiene independiente del tablero demográfico.
  let conclusionPage = doc.addPage([612, 792]);
  sectionStartPage.F = doc.getPageCount();
  const conclusionMargin = 72;
  const conclusionWidth = 612 - conclusionMargin * 2;
  let conclusionY = PAGE_TOP;
  const nextConclusionPage = () => {
    conclusionPage = doc.addPage([612, 792]);
    conclusionY = PAGE_TOP;
  };
  const conclusionParagraph = (text: string, options: { size?: number; gap?: number; font?: PDFFont; bold?: boolean; italic?: boolean; after?: number } = {}) => {
    const size = options.size ?? BODY_SIZE;
    // Interlineado 1.5 (mismo criterio de B / método / resultados).
    const gap = options.gap ?? size * 1.5;
    const font = options.bold ? bold : options.italic ? italic : regular;
    const lines = wrapResults(text, font, size, conclusionWidth);
    // Evita dejar el encabezado de sección solo: reserva espacio para las primeras líneas.
    if (lines.length) {
      const keep = Math.min(lines.length, 3) * gap + (options.after ?? 8);
      if (conclusionY - keep < PAGE_BOTTOM) nextConclusionPage();
    }
    lines.forEach((line, index) => {
      if (conclusionY - gap < PAGE_BOTTOM) nextConclusionPage();
      const words = line.split(" ");
      if (index < lines.length - 1 && words.length > 1) {
        const wordsWidth = words.reduce((total, word) => total + font.widthOfTextAtSize(word, size), 0);
        const wordGap = (conclusionWidth - wordsWidth) / (words.length - 1);
        let currentX = conclusionMargin;
        for (const word of words) {
          conclusionPage.drawText(word, { x: currentX, y: conclusionY, size, font, color: distributionInk });
          currentX += font.widthOfTextAtSize(word, size) + wordGap;
        }
      } else conclusionPage.drawText(line, { x: conclusionMargin, y: conclusionY, size, font, color: distributionInk });
      conclusionY -= gap;
    });
    conclusionY -= options.after ?? 8;
  };
  conclusionPage.drawText("F) Conclusión final de la evaluación", {
    x: conclusionMargin, y: conclusionY, size: 12, font: bold, color: blue,
  });
  conclusionY -= 27;
  const results = input.executiveResults;
  const nuloBajo = results.levels.nulo + results.levels.bajo;
  const medioAltoMuyAlto = results.levels.medio + results.levels.alto + results.levels.muy_alto;
  const highRiskPresent = results.levels.alto + results.levels.muy_alto > 0
    || input.riskDistributions.domains.some(domain => domain.levels.alto + domain.levels.muy_alto > 0);
  const mediumRiskPresent = results.levels.medio > 0
    || input.riskDistributions.domains.some(domain => domain.levels.medio > 0);
  const clinicalOrViolence = results.clinicalCount > 0 || results.violenceCount > 0;
  const globalLevel = results.globalLevel;
  const globalRiskText = globalLevel ? REPORT_RISK_LABEL[globalLevel] : "Sin resultado";
  const guideApplied = input.riskGuide === "nom035_guia3" ? "Guía de Referencia III" : input.riskGuide === "nom035_guia2" ? "Guía de Referencia II" : "Guía de Referencia no asignada";
  const conditionalEnvironment = input.riskGuide === "nom035_guia3" ? " y la evaluación del entorno organizacional" : "";
  const globalDictamen = globalLevel
    ? GLOBAL_DIAGNOSIS_BLOCKS[globalLevel]
    : "No se cuenta con evaluaciones completas para determinar el nivel de riesgo global.";
  conclusionParagraph(
    `Derivado del proceso de identificación y análisis de los factores de riesgo psicosocial${conditionalEnvironment} realizado en ${normalizeDynamicText(input.companyName)} mediante la aplicación de la ${guideApplied} a ${results.evaluations} colaboradores, se determina que el centro de trabajo presenta un Nivel de Riesgo Global ${globalRiskText} (con una calificación promedio de ${results.averageScore?.toFixed(1) ?? "Sin resultado"} puntos). ${globalDictamen}`,
    { after: 12 },
  );

  const departmentField = input.demographicSections.find(field => field.name.toLocaleLowerCase("es-MX").includes("departamento"));
  const departmentGroups = departmentField?.groups.filter(group => group.evaluations > 0) ?? [];
  const departmentLeaders = [...departmentGroups].sort((a, b) =>
    ((b.levels.alto + b.levels.muy_alto) / b.evaluations) - ((a.levels.alto + a.levels.muy_alto) / a.evaluations),
  );
  const highestDepartmentRate = departmentLeaders.length
    ? (departmentLeaders[0].levels.alto + departmentLeaders[0].levels.muy_alto) / departmentLeaders[0].evaluations
    : -1;
  const highestDepartments = highestDepartmentRate < 0 ? "Sin resultado"
    : highestDepartmentRate === 0 ? "Sin incidencia en nivel Alto o Muy Alto"
    : departmentLeaders.filter(group => (group.levels.alto + group.levels.muy_alto) / group.evaluations === highestDepartmentRate)
      .map(group => normalizeDynamicText(group.name)).join(", ");
  const topCategoryMeta = input.riskDistributions.categoryTop;
  const topCategory = topCategoryMeta?.name ? normalizeDynamicText(topCategoryMeta.name) : "Sin resultado";
  const topCategoryLevels = input.riskDistributions.categories.find(category => category.name === topCategoryMeta?.name)?.levels;
  const topCategoryCriticalPeople = topCategoryLevels
    ? topCategoryLevels.alto + topCategoryLevels.muy_alto
    : 0;
  const topCategoryCriticalShare = percent(topCategoryCriticalPeople, results.evaluations);
  const topDomain = input.riskDistributions.domainTop;
  const topDomainName = topDomain?.name ? normalizeDynamicText(topDomain.name) : "Sin resultado";
  const topDomainLevels = input.riskDistributions.domains.find(domain => domain.name === topDomain?.name)?.levels;
  const topDomainCriticalPeople = topDomainLevels
    ? topDomainLevels.alto + topDomainLevels.muy_alto
    : 0;
  const topDomainCriticalShare = percent(topDomainCriticalPeople, results.evaluations);
  const levelText = (level: RiskLevel) => `${results.levels[level]} (${percent(results.levels[level], results.evaluations)})`;
  conclusionParagraph(
    `Al desglosar los resultados a nivel individual, el ${percent(nuloBajo, results.evaluations)} de la plantilla (${nuloBajo} personas) se encuentra en niveles de riesgo Nulo o Bajo, mientras que el ${percent(medioAltoMuyAlto, results.evaluations)} (${medioAltoMuyAlto} personas) presenta algún grado de vulnerabilidad: ${levelText("medio")} en nivel Medio, ${levelText("alto")} en nivel Alto y ${levelText("muy_alto")} en nivel Muy Alto. El análisis por dimensiones evidencia que la principal área de oportunidad se concentra en la categoría ${topCategory} (${topCategoryCriticalShare} / ${topCategoryCriticalPeople} personas en riesgo Alto/Muy Alto) y específicamente en el dominio ${topDomainName} (${topDomainCriticalShare} / ${topDomainCriticalPeople} personas), con mayor incidencia en el departamento de ${highestDepartments}.`,
    { after: 6 },
  );
  const clinicalPercent = percent(results.clinicalCount, results.guide1Evaluated);
  const violencePercent = percent(results.violenceCount, results.evaluations);
  const hasClinicalAlerts = results.clinicalCount > 0;
  const hasViolenceAlerts = results.violenceCount > 0;
  const alertBlock = hasClinicalAlerts && hasViolenceAlerts
    ? `Como foco de atención legal inmediata, se identificó que ${results.clinicalCount} colaboradores (${clinicalPercent}) requieren canalización clínica obligatoria por Acontecimientos Traumáticos Severos (Numeral 5.5), además de detectarse ${results.violenceCount} casos (${violencePercent}) en niveles Alto y Muy Alto de Violencia Laboral, lo que exige la activación simultánea de los protocolos de salud y de atención a quejas.`
    : hasClinicalAlerts
      ? `En materia de atención clínica prioritaria (Numeral 5.5), se identificó que ${results.clinicalCount} colaboradores (${clinicalPercent}) requieren canalización obligatoria a servicios de salud por Acontecimientos Traumáticos Severos (Guía I). Por otro lado, no se registraron casos críticos (Alto o Muy Alto) en el dominio de Violencia Laboral.`
      : hasViolenceAlerts
        ? `Respecto a los factores de atención prioritaria, no se detectaron casos que requieran valoración clínica por Acontecimientos Traumáticos Severos (0%). Sin embargo, se identificaron ${results.violenceCount} casos (${violencePercent}) en niveles Alto y Muy Alto de Violencia Laboral, lo que obliga a activar de inmediato el protocolo interno de atención y medidas cautelares.`
        : "Como indicador favorable, la evaluación de la Guía de Referencia I (aplicada al 100% de la plantilla) no detectó colaboradores que requieran valoración clínica por Acontecimientos Traumáticos Severos (0%), ni se registraron casos en niveles Alto o Muy Alto en el dominio de Violencia Laboral (0%).";
  conclusionParagraph(alertBlock, { after: 12 });

  const interventionFocus = highRiskPresent || clinicalOrViolence
    ? "acciones correctivas y clínicas de primer, segundo y tercer nivel sobre los grupos y personas en situación de vulnerabilidad"
    : mediumRiskPresent || medioAltoMuyAlto > 0
      ? "acciones preventivas de primer y segundo nivel mediante capacitación y sensibilización grupal"
      : "acciones de primer nivel enfocadas en la difusión de políticas y mejora continua";
  const nextEvaluationDate = (() => {
    // Día/mes de la asignación del formulario; año = periodo evaluado + 2.
    if (!input.periodStartAt) return String(input.year + 2);
    const assigned = new Date(input.periodStartAt);
    const next = new Date(assigned);
    next.setFullYear(input.year + 2);
    return longDate(next.toISOString()) ?? String(input.year + 2);
  })();
  conclusionParagraph(
    `En cumplimiento con el Capítulo 8 de la NOM-035-STPS, este diagnóstico constituye la línea base técnica para ejecutar el Programa de Intervención correspondiente durante el periodo vigente, priorizando ${interventionFocus} con el fin de salvaguardar la salud mental de los colaboradores, prevenir actos de violencia laboral y consolidar un entorno organizacional favorable antes de la siguiente evaluación reglamentaria el ${nextEvaluationDate}.`,
    { after: 12 },
  );

  // Apartado G: cada nivel selecciona su bloque condicional del documento base.
  let interventionPage = doc.addPage([612, 792]);
  sectionStartPage.G = doc.getPageCount();
  const interventionMargin = 72;
  const interventionWidth = 612 - interventionMargin * 2;
  let interventionY = PAGE_TOP;
  const nextInterventionPage = () => {
    interventionPage = doc.addPage([612, 792]);
    interventionY = PAGE_TOP;
  };
  const interventionText = (text: string, options: { size?: number; gap?: number; font?: PDFFont; after?: number; justify?: boolean } = {}) => {
    const size = options.size ?? BODY_SIZE;
    // Interlineado 1.5 para párrafos del inciso G.
    const gap = options.gap ?? size * 1.5;
    const font = options.font ?? regular;
    const lines = wrapResults(text, font, size, interventionWidth);
    lines.forEach((line, index) => {
      if (interventionY - gap < PAGE_BOTTOM) nextInterventionPage();
      const words = line.split(" ");
      // Justifica todas las líneas excepto la última, para evitar huecos grandes.
      if (options.justify && index < lines.length - 1 && words.length > 1) {
        const wordsWidth = words.reduce((total, word) => total + font.widthOfTextAtSize(word, size), 0);
        const wordGap = (interventionWidth - wordsWidth) / (words.length - 1);
        let currentX = interventionMargin;
        for (const word of words) {
          interventionPage.drawText(word, { x: currentX, y: interventionY, size, font, color: distributionInk });
          currentX += font.widthOfTextAtSize(word, size) + wordGap;
        }
      } else interventionPage.drawText(line, { x: interventionMargin, y: interventionY, size, font, color: distributionInk });
      interventionY -= gap;
    });
    interventionY -= options.after ?? 5;
  };
  const interventionBlock = (planeTitle: string, caseTitle: string, body: string) => {
    const entries = [
      { text: planeTitle, size: 12, gap: 12 * 1.5, font: bold, after: 4 },
      { text: caseTitle.endsWith(".") ? caseTitle : `${caseTitle}.`, size: BODY_SIZE, gap: BODY_SIZE * 1.5, font: bold, after: 4 },
      { text: body, size: BODY_SIZE, gap: BODY_SIZE * 1.5, font: regular, after: 10 },
    ];
    const estimatedHeight = entries.reduce((total, entry) =>
      total + wrapResults(entry.text, entry.font, entry.size, interventionWidth).length * entry.gap + entry.after, 0);
    // No dejar el bloque de sección solo al final de la hoja.
    if (interventionY - Math.min(estimatedHeight, BODY_GAP * 6) < PAGE_BOTTOM) nextInterventionPage();
    interventionText(entries[0].text, { size: entries[0].size, gap: entries[0].gap, font: entries[0].font, after: entries[0].after });
    interventionText(entries[1].text, { size: entries[1].size, gap: entries[1].gap, font: entries[1].font, after: entries[1].after });
    interventionText(entries[2].text, { size: entries[2].size, gap: entries[2].gap, font: entries[2].font, after: entries[2].after, justify: true });
  };
  interventionPage.drawText("G) RECOMENDACIONES Y ACCIONES DE INTERVENCIÓN:", {
    x: interventionMargin, y: interventionY, size: 12, font: bold, color: blue,
  });
  interventionY -= 34;

  const riskLevel = input.executiveResults.globalLevel;
  const riskLabel = riskLevel ? REPORT_RISK_LABEL[riskLevel] : "Sin resultado";
  const averagePoints = input.executiveResults.averageScore?.toFixed(1) ?? "Sin resultado";
  const categoryLabel = input.riskDistributions.categoryTop?.name ? normalizeDynamicText(input.riskDistributions.categoryTop.name) : "Sin resultado";
  const domainLabel = input.riskDistributions.domainTop?.name ? normalizeDynamicText(input.riskDistributions.domainTop.name) : "Sin resultado";

  const organizationalCase = riskLevel === "nulo" || riskLevel === "bajo" ? "A"
    : riskLevel === "medio" ? "B" : "C";
  const organizationalTitles = {
    A: "Mantenimiento y Mejora Continua",
    B: "Intervención Preventiva Organizacional",
    C: "Revisión y Rediseño Organizacional Inmediato",
  };
  const organizationalText = {
    A: `Al obtener un nivel de riesgo global ${riskLabel} (${averagePoints} puntos en ${input.executiveResults.evaluations} evaluaciones), las acciones organizacionales se enfocan en conservar la vigencia y visibilidad de la Política de Prevención de Riesgos Psicosociales, difundir los mecanismos confidenciales de queja y realizar monitoreos periódicos de clima laboral para sostener las condiciones favorables actuales.`,
    B: `Al registrarse un nivel de riesgo global ${riskLabel} (${averagePoints} puntos), es necesario revisar y actualizar la Política de Prevención de Riesgos Psicosociales, reforzar su difusión en todo el centro de trabajo e implementar un Programa de Intervención preventivo enfocado principalmente en la categoría ${categoryLabel}.`,
    C: `Debido al nivel de riesgo global ${riskLabel} (${averagePoints} puntos), es obligatorio reestructurar la Política de Prevención de Riesgos Psicosociales, ejecutar un Programa de Intervención formal, auditar la distribución de cargas de trabajo, precisar las descripciones de puesto y fortalecer los canales de comunicación institucional, priorizando la categoría ${categoryLabel}.`,
  };
  interventionBlock("1. Plano Organizacional (Primer Nivel)", organizationalTitles[organizationalCase], organizationalText[organizationalCase]);

  const departmentFieldForAction = input.demographicSections.find(field => field.name.toLocaleLowerCase("es-MX").includes("departamento"));
  const actionDepartments = departmentFieldForAction?.groups.filter(group => group.evaluations > 0) ?? [];
  const criticalDepartments = actionDepartments.filter(group => group.levels.alto + group.levels.muy_alto > 0);
  const mediumDepartments = actionDepartments.filter(group => group.levels.medio > 0 && group.levels.alto + group.levels.muy_alto === 0);
  const groupCase = criticalDepartments.length ? "C" : mediumDepartments.length ? "B" : "A";
  const groupTitles = {
    A: "Reforzamiento del Clima Laboral",
    B: "Sensibilización Preventiva por Áreas",
    C: "Intervención Focalizada por Áreas",
  };
  const mediumDepartmentNames = mediumDepartments.map(group => normalizeDynamicText(group.name)).join(", ") || "Ninguno";
  const criticalDepartmentNames = criticalDepartments.map(group => normalizeDynamicText(group.name)).join(", ") || "Ninguno";
  const groupText = {
    A: "Al no registrarse concentraciones de riesgo Medio, Alto o Muy Alto por departamento, las acciones grupales se enfocarán en mantener las prácticas de reconocimiento, integración y comunicación abierta para detectar de forma temprana cualquier variación en los equipos de trabajo.",
    B: `Aunque no se presentan departamentos en niveles críticos (Alto o Muy Alto), se detectaron focos preventivos en nivel Medio. Se recomienda implementar sesiones de sensibilización, talleres de comunicación y fortalecimiento del apoyo social en: ${mediumDepartmentNames}, atendiendo especialmente el dominio ${domainLabel}.`,
    C: `Al identificarse ${criticalDepartments.length} departamento(s) con incidencia en niveles Alto o Muy Alto, es obligatorio implementar campañas de sensibilización, capacitación en liderazgo positivo, talleres de manejo del estrés y dinámicas de apoyo social dirigidas prioritariamente a los grupos vulnerables en: ${criticalDepartmentNames}, con énfasis en el dominio ${domainLabel}.`,
  };
  interventionY -= 14;
  interventionBlock("2. Plano Grupal (Segundo Nivel)", groupTitles[groupCase], groupText[groupCase]);

  const thirdLevelPresent = input.executiveResults.thirdLevelEmployees > 0;
  const clinicalTitle = thirdLevelPresent ? "Atención Clínica y Protocolaria Obligatoria" : "Prevención General";
  const clinicalText = thirdLevelPresent
    ? `En apego a los numerales 5.5, 5.6 y 8.2 de la NOM-035-STPS, es obligatorio activar los protocolos de atención y canalizar a valoración médica o psicológica (institución de seguridad social, privada o médico de la empresa) a los ${input.executiveResults.thirdLevelEmployees} colaboradores identificados en situación crítica (${input.executiveResults.clinicalCount} por Acontecimientos Traumáticos Severos, ${input.executiveResults.violenceCount} por Violencia Laboral crítica y ${input.executiveResults.levels.muy_alto} por Riesgo Global Muy Alto), garantizando su seguimiento clínico y estricta confidencialidad.`
    : "No se detectaron colaboradores que requieran intervención clínica o valoración psicológica individual obligatoria (0 casos en Acontecimientos Traumáticos Severos, Violencia Laboral crítica o Riesgo Global Muy Alto); se recomienda mantener disponibles recursos informativos de salud mental y los canales confidenciales de atención preventiva.";
  interventionY -= 14;
  interventionBlock("3. Plano Individual / Clínico (Tercer Nivel)", clinicalTitle, clinicalText);

  // Plan correctivo condicional: solo se genera para Guía III con detección Alta o Muy Alta.
  const correctiveDomainNames = new Set(input.riskDistributions.domains
    .filter(domain => domain.levels.alto + domain.levels.muy_alto > 0)
    .map(domain => domain.name.toLocaleUpperCase("es-MX")));
  const globalCorrectiveRisk = input.executiveResults.globalLevel === "alto" || input.executiveResults.globalLevel === "muy_alto";
  if (globalCorrectiveRisk && input.riskDistributions.domainTop?.name) {
    correctiveDomainNames.add(input.riskDistributions.domainTop.name.toLocaleUpperCase("es-MX"));
  }
  if (input.riskGuide === "nom035_guia3" && correctiveDomainNames.size > 0) {
    const isRegisteredDepartment = (name: string) =>
      name.trim().toLocaleUpperCase("es-MX") !== "SIN DEPARTAMENTO REGISTRADO";
    const correctiveDepartmentRows = new Map(input.riskDepartmentFindings.map(row => [
      row.domainName.toLocaleUpperCase("es-MX"),
      row.criticalDepartments.filter(isRegisteredDepartment),
    ]));
    const correctiveRows: { category: string; factor: string; departments: string[]; intervention: string; impact: string }[] = [];
    const environmentDomain = "CONDICIONES EN EL AMBIENTE DE TRABAJO";
    let correctiveCategory = "";
    for (const entry of input.riskHierarchy) {
      if (entry.kind === "category") {
        correctiveCategory = entry.name;
        continue;
      }
      const domainName = entry.kind === "domain" ? entry.name : entry.domainName;
      if (!domainName || !correctiveDomainNames.has(domainName.toLocaleUpperCase("es-MX"))) continue;
      const isEnvironmentDomain = entry.kind === "domain" && domainName.toLocaleUpperCase("es-MX") === environmentDomain;
      if (entry.kind === "dimension" && domainName.toLocaleUpperCase("es-MX") === environmentDomain) continue;
      if (entry.kind !== "dimension" && !isEnvironmentDomain) continue;
      const catalog = CORRECTIVE_ACTIONS[entry.name];
      if (!catalog) continue;
      const departments = correctiveDepartmentRows.get(domainName.toLocaleUpperCase("es-MX")) ?? [];
      if (!departments.length) continue;
      correctiveRows.push({
        category: correctiveCategory,
        factor: entry.name,
        departments: departments.map(item => normalizeDynamicText(item)),
        intervention: catalog.intervention,
        impact: catalog.impact,
      });
    }
    if (correctiveRows.length) {
      let correctivePage = doc.addPage([612, 792]);
      const correctiveMargin = 42;
      const correctiveWidth = 612 - correctiveMargin * 2;
      let correctiveY = PAGE_TOP;
      const correctiveColumns = [138, 90, 180, correctiveWidth - 408];
      const correctiveHeaders = ["Factor de riesgo identificado", "Departamento", "Intervención correctiva", "Impacto esperado"];
      const correctiveTextSize = BODY_SIZE;
      const correctiveHeaderSize = 9;
      const correctiveLineGap = BODY_SIZE * 1.25;
      const correctiveHeaderGap = 12;
      const correctiveInset = 8;
      const correctiveTopPad = 12;
      const correctiveCellPad = 18;
      const drawCorrectiveJustified = (
        page: typeof correctivePage,
        lines: string[],
        x: number,
        topY: number,
        maxWidth: number,
        size: number,
        font: PDFFont,
        lineGap: number,
      ) => {
        lines.forEach((line, lineIndex) => {
          const words = line.split(" ").filter(Boolean);
          const isLast = lineIndex === lines.length - 1;
          const y = topY - lineIndex * lineGap;
          if (!isLast && words.length > 1) {
            const wordsWidth = words.reduce((total, word) => total + font.widthOfTextAtSize(word, size), 0);
            const wordGap = (maxWidth - wordsWidth) / (words.length - 1);
            let currentX = x;
            for (const word of words) {
              page.drawText(word, { x: currentX, y, size, font, color: distributionInk });
              currentX += font.widthOfTextAtSize(word, size) + wordGap;
            }
          } else if (line) {
            page.drawText(line, { x, y, size, font, color: distributionInk });
          }
        });
      };
      const factorLabelLines = (category: string, factor: string) => {
        const maxWidth = correctiveColumns[0] - correctiveInset * 2;
        const categoryLines = wrapResults(category ? `- ${category} -` : "-", bold, correctiveTextSize, maxWidth)
          .map(text => ({ text, font: bold }));
        const factorLines = wrapResults(`${factor}*`, regular, correctiveTextSize, maxWidth)
          .map(text => ({ text, font: regular }));
        return [...categoryLines, ...factorLines];
      };
      const drawCorrectiveHeader = () => {
        const headerLines = correctiveHeaders.map((label, index) =>
          wrapResults(label, bold, correctiveHeaderSize, Math.max(20, correctiveColumns[index] - correctiveInset * 2)));
        const cellHeight = Math.max(...headerLines.map(lines => lines.length * correctiveHeaderGap + correctiveCellPad), 34);
        let x = correctiveMargin;
        correctiveHeaders.forEach((_label, index) => {
          const lines = headerLines[index];
          const colW = correctiveColumns[index];
          correctivePage.drawRectangle({
            x,
            y: correctiveY - cellHeight,
            width: colW,
            height: cellHeight,
            color: rgb(0.95, 0.95, 0.96),
            borderColor: rgb(0.35, 0.35, 0.37),
            borderWidth: 0.5,
          });
          const blockHeight = lines.length * correctiveHeaderGap;
          const startY = correctiveY - (cellHeight - blockHeight) / 2 - correctiveHeaderSize * 0.15;
          lines.forEach((line, lineIndex) => {
            const measured = bold.widthOfTextAtSize(line, correctiveHeaderSize);
            const textX = x + Math.max(correctiveInset, (colW - measured) / 2);
            correctivePage.drawText(line, {
              x: Math.min(textX, x + colW - correctiveInset - 1),
              y: startY - lineIndex * correctiveHeaderGap,
              size: correctiveHeaderSize,
              font: bold,
              color: distributionInk
            });
          });
          x += colW;
          if (index === correctiveHeaders.length - 1) correctiveY -= cellHeight;
        });
      };
      {
        const correctiveTitle = "PLAN DE INTERVENCIÓN CORRECTIVO:";
        const correctiveTitleSize = 12;
        correctivePage.drawText(correctiveTitle, {
          x: correctiveMargin + (correctiveWidth - bold.widthOfTextAtSize(correctiveTitle, correctiveTitleSize)) / 2,
          y: correctiveY,
          size: correctiveTitleSize,
          font: bold,
          color: blue,
        });
      }
      correctiveY -= 45;
      drawCorrectiveHeader();
      for (const row of correctiveRows) {
        const factorLines = factorLabelLines(row.category, row.factor);
        const cells = [row.departments.join(", "), row.intervention, row.impact];
        const fonts = [regular, regular, regular];
        const sizes = [correctiveTextSize, correctiveTextSize, correctiveTextSize];
        const wrapped = cells.map((text, index) => wrapResults(text, fonts[index], sizes[index], correctiveColumns[index + 1] - correctiveInset * 2));
        const rowHeight = Math.max(
          44,
          factorLines.length * correctiveLineGap + correctiveCellPad,
          ...wrapped.map(lines => lines.length * correctiveLineGap + correctiveCellPad),
        );
        if (correctiveY - rowHeight < PAGE_BOTTOM) {
          correctivePage = doc.addPage([612, 792]);
          correctiveY = PAGE_TOP;
          drawCorrectiveHeader();
        }
        let x = correctiveMargin;
        correctivePage.drawRectangle({ x, y: correctiveY - rowHeight, width: correctiveColumns[0], height: rowHeight, color: white, borderColor: rgb(0.65, 0.65, 0.67), borderWidth: 0.4 });
        // Columna 1 (factor): alineada a la izquierda, sin justificar.
        factorLines.forEach((line, lineIndex) => {
          correctivePage.drawText(line.text, {
            x: x + correctiveInset,
            y: correctiveY - correctiveTopPad - lineIndex * correctiveLineGap,
            size: correctiveTextSize,
            font: line.font,
            color: distributionInk,
          });
        });
        x += correctiveColumns[0];
        cells.forEach((_, index) => {
          correctivePage.drawRectangle({
            x,
            y: correctiveY - rowHeight,
            width: correctiveColumns[index + 1],
            height: rowHeight,
            color: index % 2 ? white : rgb(0.99, 0.99, 0.99),
            borderColor: rgb(0.65, 0.65, 0.67),
            borderWidth: 0.4,
          });
          if (index === 0) {
            // Columna 2 (departamento): izquierda, sin justificar.
            wrapped[index].forEach((line, lineIndex) => {
              correctivePage.drawText(line, {
                x: x + correctiveInset,
                y: correctiveY - correctiveTopPad - lineIndex * correctiveLineGap,
                size: sizes[index],
                font: fonts[index],
                color: distributionInk,
              });
            });
          } else {
            // Columnas 3 y 4: justificadas.
            drawCorrectiveJustified(
              correctivePage,
              wrapped[index],
              x + correctiveInset,
              correctiveY - correctiveTopPad,
              correctiveColumns[index + 1] - correctiveInset * 2,
              sizes[index],
              fonts[index],
              correctiveLineGap,
            );
          }
          x += correctiveColumns[index + 1];
        });
        correctiveY -= rowHeight;
      }
    }
  }

  // Plan preventivo independiente para dominios con evaluaciones en nivel Medio.
  const preventiveDomainNames = new Set(input.riskDistributions.domains
    .filter(domain => domain.levels.medio > 0 && domain.levels.alto + domain.levels.muy_alto === 0)
    .map(domain => domain.name.toLocaleUpperCase("es-MX")));
  if (input.riskGuide === "nom035_guia3" && preventiveDomainNames.size > 0) {
    const isRegisteredDepartment = (name: string) =>
      name.trim().toLocaleUpperCase("es-MX") !== "SIN DEPARTAMENTO REGISTRADO";
    const mediumDepartmentRows = new Map(input.riskDepartmentFindings.map(row => [
      row.domainName.toLocaleUpperCase("es-MX"),
      row.mediumDepartments.filter(isRegisteredDepartment),
    ]));
    const preventiveRows: { category: string; factor: string; departments: string[]; intervention: string; impact: string }[] = [];
    const preventiveEnvironmentDomain = "CONDICIONES EN EL AMBIENTE DE TRABAJO";
    let preventiveCategory = "";
    for (const entry of input.riskHierarchy) {
      if (entry.kind === "category") {
        preventiveCategory = entry.name;
        continue;
      }
      const domainName = entry.kind === "domain" ? entry.name : entry.domainName;
      if (!domainName || !preventiveDomainNames.has(domainName.toLocaleUpperCase("es-MX"))) continue;
      const isEnvironmentDomain = entry.kind === "domain" && domainName.toLocaleUpperCase("es-MX") === preventiveEnvironmentDomain;
      if (entry.kind === "dimension" && domainName.toLocaleUpperCase("es-MX") === preventiveEnvironmentDomain) continue;
      if (entry.kind !== "dimension" && !isEnvironmentDomain) continue;
      const catalog = PREVENTIVE_ACTIONS[entry.name];
      if (!catalog) continue;
      const departments = mediumDepartmentRows.get(domainName.toLocaleUpperCase("es-MX")) ?? [];
      if (!departments.length) continue;
      preventiveRows.push({
        category: preventiveCategory,
        factor: entry.name,
        departments: departments.map(item => normalizeDynamicText(item)),
        intervention: catalog.intervention,
        impact: catalog.impact,
      });
    }
    if (preventiveRows.length) {
      let preventivePage = doc.addPage([612, 792]);
      const preventiveMargin = 42;
      const preventiveWidth = 612 - preventiveMargin * 2;
      let preventiveY = PAGE_TOP;
      const preventiveColumns = [138, 90, 180, preventiveWidth - 408];
      const preventiveHeaders = ["Factor de riesgo identificado", "Departamento", "Intervención Dinámica (Nivel Medio)", "Impacto Esperado"];
      const preventiveTextSize = BODY_SIZE;
      const preventiveHeaderSize = 9;
      const preventiveLineGap = BODY_SIZE * 1.25;
      const preventiveHeaderGap = 12;
      const preventiveInset = 8;
      const preventiveTopPad = 12;
      const preventiveCellPad = 18;
      const drawPreventiveJustified = (
        page: typeof preventivePage,
        lines: string[],
        x: number,
        topY: number,
        maxWidth: number,
        size: number,
        font: PDFFont,
        lineGap: number,
      ) => {
        lines.forEach((line, lineIndex) => {
          const words = line.split(" ").filter(Boolean);
          const isLast = lineIndex === lines.length - 1;
          const y = topY - lineIndex * lineGap;
          if (!isLast && words.length > 1) {
            const wordsWidth = words.reduce((total, word) => total + font.widthOfTextAtSize(word, size), 0);
            const wordGap = (maxWidth - wordsWidth) / (words.length - 1);
            let currentX = x;
            for (const word of words) {
              page.drawText(word, { x: currentX, y, size, font, color: distributionInk });
              currentX += font.widthOfTextAtSize(word, size) + wordGap;
            }
          } else if (line) {
            page.drawText(line, { x, y, size, font, color: distributionInk });
          }
        });
      };
      const factorLabelLines = (category: string, factor: string) => {
        const maxWidth = preventiveColumns[0] - preventiveInset * 2;
        const categoryLines = wrapResults(category ? `- ${category} -` : "-", bold, preventiveTextSize, maxWidth)
          .map(text => ({ text, font: bold }));
        const factorLines = wrapResults(`${factor}*`, regular, preventiveTextSize, maxWidth)
          .map(text => ({ text, font: regular }));
        return [...categoryLines, ...factorLines];
      };
      const drawPreventiveHeader = () => {
        const headerLines = preventiveHeaders.map((label, index) =>
          wrapResults(label, bold, preventiveHeaderSize, Math.max(20, preventiveColumns[index] - preventiveInset * 2)));
        const cellHeight = Math.max(...headerLines.map(lines => lines.length * preventiveHeaderGap + preventiveCellPad), 34);
        let x = preventiveMargin;
        preventiveHeaders.forEach((_label, index) => {
          const lines = headerLines[index];
          const colW = preventiveColumns[index];
          preventivePage.drawRectangle({
            x,
            y: preventiveY - cellHeight,
            width: colW,
            height: cellHeight,
            color: rgb(0.95, 0.95, 0.96),
            borderColor: rgb(0.35, 0.35, 0.37),
            borderWidth: 0.5,
          });
          const blockHeight = lines.length * preventiveHeaderGap;
          const startY = preventiveY - (cellHeight - blockHeight) / 2 - preventiveHeaderSize * 0.15;
          lines.forEach((line, lineIndex) => {
            const measured = bold.widthOfTextAtSize(line, preventiveHeaderSize);
            const textX = x + Math.max(preventiveInset, (colW - measured) / 2);
            preventivePage.drawText(line, {
              x: Math.min(textX, x + colW - preventiveInset - 1),
              y: startY - lineIndex * preventiveHeaderGap,
              size: preventiveHeaderSize,
              font: bold,
              color: distributionInk,
            });
          });
          x += colW;
          if (index === preventiveHeaders.length - 1) preventiveY -= cellHeight;
        });
      };
      {
        const preventiveTitle = "PLAN DE INTERVENCIÓN PREVENTIVO:";
        const preventiveTitleSize = 12;
        preventivePage.drawText(preventiveTitle, {
          x: preventiveMargin + (preventiveWidth - bold.widthOfTextAtSize(preventiveTitle, preventiveTitleSize)) / 2,
          y: preventiveY,
          size: preventiveTitleSize,
          font: bold,
          color: blue,
        });
      }
      preventiveY -= 45;
      drawPreventiveHeader();
      for (const row of preventiveRows) {
        const factorLines = factorLabelLines(row.category, row.factor);
        const cells = [row.departments.join(", "), row.intervention, row.impact];
        const fonts = [regular, regular, regular];
        const sizes = [preventiveTextSize, preventiveTextSize, preventiveTextSize];
        const wrapped = cells.map((text, index) =>
          wrapResults(text, fonts[index], sizes[index], preventiveColumns[index + 1] - preventiveInset * 2));
        const rowHeight = Math.max(
          44,
          factorLines.length * preventiveLineGap + preventiveCellPad,
          ...wrapped.map(lines => lines.length * preventiveLineGap + preventiveCellPad),
        );
        if (preventiveY - rowHeight < PAGE_BOTTOM) {
          preventivePage = doc.addPage([612, 792]);
          preventiveY = PAGE_TOP;
          drawPreventiveHeader();
        }
        let x = preventiveMargin;
        preventivePage.drawRectangle({
          x, y: preventiveY - rowHeight, width: preventiveColumns[0], height: rowHeight,
          color: white, borderColor: rgb(0.65, 0.65, 0.67), borderWidth: 0.4,
        });
        factorLines.forEach((line, lineIndex) => {
          preventivePage.drawText(line.text, {
            x: x + preventiveInset,
            y: preventiveY - preventiveTopPad - lineIndex * preventiveLineGap,
            size: preventiveTextSize,
            font: line.font,
            color: distributionInk,
          });
        });
        x += preventiveColumns[0];
        cells.forEach((_, index) => {
          preventivePage.drawRectangle({
            x,
            y: preventiveY - rowHeight,
            width: preventiveColumns[index + 1],
            height: rowHeight,
            color: index % 2 ? white : rgb(0.99, 0.99, 0.99),
            borderColor: rgb(0.65, 0.65, 0.67),
            borderWidth: 0.4,
          });
          if (index === 0) {
            wrapped[index].forEach((line, lineIndex) => {
              preventivePage.drawText(line, {
                x: x + preventiveInset,
                y: preventiveY - preventiveTopPad - lineIndex * preventiveLineGap,
                size: sizes[index],
                font: fonts[index],
                color: distributionInk,
              });
            });
          } else {
            drawPreventiveJustified(
              preventivePage,
              wrapped[index],
              x + preventiveInset,
              preventiveY - preventiveTopPad,
              preventiveColumns[index + 1] - preventiveInset * 2,
              sizes[index],
              fonts[index],
              preventiveLineGap,
            );
          }
          x += preventiveColumns[index + 1];
        });
        preventiveY -= rowHeight;
      }
    }
  }

  // Plan de canalización clínico para casos de violencia crítica o acontecimientos traumáticos severos.
  // Si hay canalización, la segunda lista y el apartado H comparten la misma hoja.
  let shareResponsibleWithAction: { page: ReturnType<typeof doc.addPage>; y: number } | null = null;
  if (input.executiveResults.violenceCount > 0) {
    let actionPage = doc.addPage([612, 792]);
    const actionMargin = 72;
    const actionWidth = 612 - actionMargin * 2;
    let actionY = PAGE_TOP;
    const nextActionPage = () => {
      actionPage = doc.addPage([612, 792]);
      actionY = PAGE_TOP;
    };
    const actionText = (text: string, options: { size?: number; gap?: number; font?: PDFFont; color?: ReturnType<typeof rgb>; after?: number; justify?: boolean; center?: boolean } = {}) => {
      const size = options.size ?? BODY_SIZE;
      // Interlineado 1.5 (mismo criterio del resto del informe).
      const gap = options.gap ?? size * 1.5;
      const font = options.font ?? regular;
      const lines = wrapResults(text, font, size, actionWidth);
      if (lines.length && actionY - Math.min(lines.length, 3) * gap < PAGE_BOTTOM) nextActionPage();
      lines.forEach((line, lineIndex) => {
        if (actionY - gap < PAGE_BOTTOM) nextActionPage();
        const words = line.split(" ");
        if (options.justify && lineIndex < lines.length - 1 && words.length > 1) {
          const wordsWidth = words.reduce((total, word) => total + font.widthOfTextAtSize(word, size), 0);
          const wordGap = (actionWidth - wordsWidth) / (words.length - 1);
          let currentX = actionMargin;
          for (const word of words) {
            actionPage.drawText(word, { x: currentX, y: actionY, size, font, color: options.color ?? distributionInk });
            currentX += font.widthOfTextAtSize(word, size) + wordGap;
          }
        } else {
          const x = options.center
            ? actionMargin + (actionWidth - font.widthOfTextAtSize(line, size)) / 2
            : actionMargin;
          actionPage.drawText(line, { x, y: actionY, size, font, color: options.color ?? distributionInk });
        }
        actionY -= gap;
      });
      actionY -= options.after ?? 6;
    };

    actionText("PLAN DE CANALIZACIÓN: EVENTO TRAUMÁTICO SEVERO, VIOLENCIA LABORAL Y MOBBING", {
      size: 12, font: bold, color: blue, after: 16, center: true,
    });
    actionText("Tipo de Intervención:", { font: bold, color: dynamicBlack, after: 4 });
    [
      "1. Activación inmediata del Protocolo de Atención de Casos de Violencia Laboral y Mobbing.",
      "2. Realización de entrevistas confidenciales y seguras con las personas afectadas para documentar los hechos.",
      "3. Implementación de medidas de protección cautelares para evitar la reincidencia o represalias.",
      "4. Sesiones de sensibilización grupal sobre respeto, ética y límites profesionales en los departamentos afectados.",
    ].forEach(line => actionText(line, { after: 2 }));
    actionText("Impacto Esperado:", { font: bold, color: dynamicBlack, after: 4 });
    actionText("Garantizar un entorno libre de hostigamiento, mejorar la seguridad psicológica del equipo y cumplir con la responsabilidad legal de proteger la integridad de los trabajadores, fortaleciendo la confianza en los mecanismos institucionales de la empresa.", { justify: true, after: 16 });
    const drawAffectedList = (title: string, names: string[], emptyLabel: string) => {
      actionText(title, { font: bold, color: dynamicBlack, after: 8, center: true });
      const items = (names.length ? names : [emptyLabel]).map((name, index) =>
        `${index + 1}.- ${normalizeDynamicText(name)}`);
      const size = BODY_SIZE;
      const gap = size * 1.5;
      if (items.length <= 1) {
        items.forEach(item => actionText(item, { after: 2 }));
        actionY -= 8;
        return;
      }
      const colGap = 18;
      const colWidth = (actionWidth - colGap) / 2;
      const leftX = actionMargin;
      const rightX = actionMargin + colWidth + colGap;
      const mid = Math.ceil(items.length / 2);
      const columns = [items.slice(0, mid), items.slice(mid)].map(colItems =>
        colItems.flatMap(item => wrapResults(item, regular, size, colWidth)));
      const rows = Math.max(columns[0].length, columns[1].length);
      for (let row = 0; row < rows; row++) {
        if (actionY - gap < PAGE_BOTTOM) nextActionPage();
        if (columns[0][row]) {
          actionPage.drawText(columns[0][row], {
            x: leftX, y: actionY, size, font: regular, color: distributionInk,
          });
        }
        if (columns[1][row]) {
          actionPage.drawText(columns[1][row], {
            x: rightX, y: actionY, size, font: regular, color: distributionInk,
          });
        }
        actionY -= gap;
      }
      actionY -= 10;
    };

    drawAffectedList(
      "LISTA DE PERSONAS AFECTADAS POR VIOLENCIA:",
      [...new Set(input.executiveResults.violenceEmployees)],
      "SIN CASOS DE VIOLENCIA DETECTADOS",
    );
    // Segunda lista + apartado H comparten la página siguiente.
    nextActionPage();
    drawAffectedList(
      "LISTA DE PERSONAS AFECTADAS POR EVENTO TRAUMÁTICO SEVERO:",
      [...new Set(input.executiveResults.clinicalEmployees)],
      "SIN CASOS DE EVENTO TRAUMATICO SEVERO DETECTADO",
    );
    shareResponsibleWithAction = { page: actionPage, y: actionY };
  }

  // Apartado H: tabla de firmas 2×2 idéntica al reporte individual (mayúsculas + tipografía).
  const responsibleMargin = 56.69291338582678;
  const responsibleWidth = 498.6141732283464;
  const responsibleColumnWidth = responsibleWidth / 2;
  const responsibleInk = rgb(0.15, 0.15, 0.17);
  const responsibleLine = rgb(0.8, 0.8, 0.82);
  const signInset = 10;
  const signTitleSize = 9;
  const signInfoSize = 8.5;
  const signHeight = 78;
  const signInfoLineGap = 13;
  const upSign = (value: string | number | null | undefined) => String(value ?? "").toLocaleUpperCase("es");
  const downloadDate = upSign(longDate(input.generatedAt) ?? date(input.generatedAt));
  const consultantName = input.advisorName?.trim()
    ? upSign(input.advisorName)
    : upSign("Responsable no registrado");
  const consultantSpecialty = input.advisorSpecialty?.trim()
    ? upSign(input.advisorSpecialty)
    : null;
  const consultantLicense = input.advisorLicense?.trim()
    ? upSign(`Cédula profesional: ${input.advisorLicense}`)
    : null;
  const representativeName = input.employerRepresentative?.trim()
    ? upSign(input.employerRepresentative)
    : null;
  const leftInfo: Array<string | null> = [consultantName, consultantSpecialty, consultantLicense, downloadDate];
  const rightInfo: Array<string | null> = [representativeName, downloadDate];
  const signInfoLines = Math.max(
    leftInfo.filter(Boolean).length || 1,
    rightInfo.filter(Boolean).length || 1,
    3,
  );
  const signInfoHeight = 14 + signInfoLines * signInfoLineGap;
  const signTotalHeight = signHeight + signInfoHeight;
  const responsibleBlockHeight = 36 + signTotalHeight;
  let responsiblePage = shareResponsibleWithAction?.page;
  // Baja un poco el bloque H para dar aire respecto a la lista superior.
  let responsibleTitleY = (shareResponsibleWithAction?.y ?? PAGE_TOP) - 48;
  if (!responsiblePage || responsibleTitleY - responsibleBlockHeight < PAGE_BOTTOM) {
    responsiblePage = doc.addPage([612, 792]);
    responsibleTitleY = PAGE_TOP - 48;
  }
  sectionStartPage.H = doc.getPageCount();
  responsiblePage.drawText("H) DATOS DEL RESPONSABLE DE LA EVALUACIÓN:", {
    x: responsibleMargin, y: responsibleTitleY, size: 12, font: bold, color: blue,
  });
  const signTop = responsibleTitleY - 28;
  const signMid = signTop - signHeight;
  const signBottom = signTop - signTotalHeight;
  responsiblePage.drawRectangle({
    x: responsibleMargin, y: signBottom, width: responsibleWidth, height: signTotalHeight,
    borderColor: responsibleLine, borderWidth: 0.9,
  });
  responsiblePage.drawLine({
    start: { x: responsibleMargin + responsibleColumnWidth, y: signTop },
    end: { x: responsibleMargin + responsibleColumnWidth, y: signBottom },
    thickness: 0.9,
    color: responsibleLine,
  });
  responsiblePage.drawLine({
    start: { x: responsibleMargin, y: signMid },
    end: { x: responsibleMargin + responsibleWidth, y: signMid },
    thickness: 0.9,
    color: responsibleLine,
  });
  const responsibleHeadings = ["FIRMA CONSULTOR RESPONSABLE", "FIRMA REPRESENTANTE DE LA EMPRESA"] as const;
  responsibleHeadings.forEach((label, index) => {
    const x = responsibleMargin + index * responsibleColumnWidth;
    responsiblePage.drawText(label, {
      x: x + (responsibleColumnWidth - bold.widthOfTextAtSize(label, signTitleSize)) / 2,
      y: signTop - 16 - signTitleSize / 2,
      size: signTitleSize,
      font: bold,
      color: responsibleInk,
    });
  });
  const advisorSignature = await embedAdvisorLogo(doc, input.advisorSignatureUrl);
  if (advisorSignature) {
    const dims = advisorSignature.scale(Math.min(1, 150 / advisorSignature.width, 48 / advisorSignature.height));
    responsiblePage.drawImage(advisorSignature, {
      x: responsibleMargin + (responsibleColumnWidth - dims.width) / 2,
      y: signMid + (signHeight - 22 - dims.height) / 2,
      width: dims.width,
      height: dims.height,
    });
  }
  const fillSignInfo = (x: number, lines: Array<string | null>) => {
    let y = signMid - 12;
    for (const value of lines) {
      if (!value) continue;
      const wrapped = wrapResults(value, bold, signInfoSize, responsibleColumnWidth - signInset * 2);
      wrapped.forEach((line, j) => {
        responsiblePage.drawText(line, {
          x: x + (responsibleColumnWidth - bold.widthOfTextAtSize(line, signInfoSize)) / 2,
          y: y - signInfoSize - j * signInfoSize * 1.15,
          size: signInfoSize,
          font: bold,
          color: responsibleInk,
        });
      });
      y -= signInfoLineGap * Math.max(1, wrapped.length);
    }
  };
  fillSignInfo(responsibleMargin, leftInfo);
  fillSignInfo(responsibleMargin + responsibleColumnWidth, rightInfo);

  // Folios del índice (página 2), alineados a la derecha en la columna reservada.
  for (const slot of tocNumberSlots) {
    const pageNum = sectionStartPage[slot.section];
    if (!pageNum) continue;
    const label = String(pageNum);
    const labelWidth = regular.widthOfTextAtSize(label, 10.5);
    contentsPage.drawText(label, {
      x: pageNumberColumn + 28 - labelWidth,
      y: slot.y,
      size: 10.5,
      font: regular,
      color: ink,
    });
  }

  // Pie como el individual: logos a la izquierda; empresa, folio y página a la derecha.
  // Portada oscura sin pie; el resto sí.
  const footerLeft = 56.7;
  const footerWidth = pageWidth - footerLeft * 2;
  const folio = `NOM035-${input.year}-${input.companyId.replace(/-/g, "").slice(0, 10).toUpperCase()}-GEN${
    input.riskGuide === "nom035_guia2" ? "-II" : input.riskGuide === "nom035_guia3" ? "-III" : ""
  }`;
  const companyFooterName = normalizeDynamicText(input.companyName);
  const wrapFooterCompany = (text: string, maxWidth: number) => {
    const words = text.split(/\s+/).filter(Boolean);
    let line = "";
    for (const word of words) {
      const next = line ? `${line} ${word}` : word;
      if (regular.widthOfTextAtSize(next, 9) > maxWidth && line) return line;
      line = next;
    }
    return line || text;
  };
  let footerLogo: PDFImage | null = null;
  try {
    footerLogo = await doc.embedPng(await fs.readFile(path.join(process.cwd(), "assets/templates/logo.png")));
  } catch {
    footerLogo = null;
  }
  const footerAdvisorLogo = await embedAdvisorLogo(doc, input.advisorLogoUrl);
  const allPages = doc.getPages();
  allPages.forEach((reportPage, index) => {
    if (index === 0) return;
    const logoHeight = 36;
    if (footerLogo) {
      const logoWidth = (footerLogo.width / footerLogo.height) * logoHeight;
      reportPage.drawImage(footerLogo, {
        x: footerLeft,
        y: 28,
        width: logoWidth,
        height: logoHeight,
      });
      if (footerAdvisorLogo) {
        const advisorWidth = (footerAdvisorLogo.width / footerAdvisorLogo.height) * logoHeight;
        reportPage.drawImage(footerAdvisorLogo, {
          x: footerLeft + logoWidth + 14,
          y: 28,
          width: advisorWidth,
          height: logoHeight,
        });
      }
    }
    const pageLabel = `Página ${index + 1} de ${allPages.length}`;
    const folioLabel = `Folio: ${folio}`;
    const companyFooter = wrapFooterCompany(companyFooterName, 180);
    reportPage.drawText(companyFooter, {
      x: footerLeft + footerWidth - regular.widthOfTextAtSize(companyFooter, 9),
      y: 56,
      size: 9,
      font: regular,
      color: muted,
    });
    reportPage.drawText(folioLabel, {
      x: footerLeft + footerWidth - regular.widthOfTextAtSize(folioLabel, 8),
      y: 44,
      size: 8,
      font: regular,
      color: muted,
    });
    reportPage.drawText(pageLabel, {
      x: footerLeft + footerWidth - regular.widthOfTextAtSize(pageLabel, 9),
      y: 32,
      size: 9,
      font: regular,
      color: muted,
    });
  });

  doc.setTitle(`Reporte general NOM-035 - ${input.companyName} - ${input.year}`);
  doc.setSubject(`Reporte general NOM-035, vista previa ${input.year}`);
  return doc.save();
}

const BLUE = rgb(0.18, 0.19, 0.61), INK = rgb(0.15, 0.15, 0.17), MUTED = rgb(0.4, 0.4, 0.43);
const WHITE = rgb(1, 1, 1), LIGHT = rgb(0.96, 0.96, 0.965), LINE = rgb(0.8, 0.8, 0.82);
const RISK: Record<RiskLevel, ReturnType<typeof rgb>> = {
  nulo: rgb(0.02, 0.69, 0.79), bajo: rgb(0.12, 0.75, 0.35), medio: rgb(0.94, 0.71, 0),
  alto: rgb(1, 0.44, 0.06), muy_alto: rgb(0.94, 0.24, 0.25),
};
const REPORT_RISK_LABEL: Record<RiskLevel, string> = { ...RISK_LEVEL_LABEL, nulo: "Nulo" };
const GLOBAL_DIAGNOSIS_BLOCKS: Record<RiskLevel, string> = {
  nulo: "Este resultado indica que el riesgo general resulta despreciable y que la organización cuenta con prácticas laborales saludables; no obstante, es indispensable sostener la difusión de la política de prevención y atender los focos aislados detectados en el diagnóstico.",
  bajo: "Este resultado refleja un entorno laboral mayormente estable, por lo que la prioridad institucional consiste en reforzar la difusión de la política de prevención de riesgos psicosociales y fortalecer los programas preventivos existentes.",
  medio: "Este resultado advierte la presencia de factores organizacionales que, de no atenderse oportunamente, pueden escalar a niveles críticos; por ello, es obligatorio revisar la política vigente e implementar un Programa de Intervención preventivo.",
  alto: "Este resultado confirma una exposición significativa a factores de riesgo psicosocial que exige implementar de forma inmediata un Programa de Intervención formal, campañas de sensibilización y, en su caso, evaluaciones específicas en las áreas críticas.",
  muy_alto: "Este resultado evidencia una exposición crítica que compromete el bienestar del personal y obliga legalmente a ejecutar un Programa de Intervención integral de los tres niveles, incluyendo evaluaciones específicas clínicas y rediseño organizacional inmediato.",
};
const CORRECTIVE_ACTIONS: Record<string, { intervention: string; impact: string }> = {
  "Condiciones en el ambiente de trabajo": {
    intervention: "Revisar las condiciones físicas y de seguridad de las áreas identificadas, implementar medidas para corregir condiciones peligrosas, inseguras, deficientes o insalubres y reforzar las inspecciones preventivas.",
    impact: "Contar con espacios de trabajo seguros, reducir la exposición a condiciones peligrosas y prevenir accidentes y afectaciones a la salud.",
  },
  "Cargas cuantitativas": {
    intervention: "Revisar la distribución de actividades y cargas de trabajo, ajustar las asignaciones cuando sea necesario y establecer mecanismos de seguimiento para evitar acumulaciones excesivas de tareas.",
    impact: "Lograr una distribución más equilibrada del trabajo y disminuir la sobrecarga laboral.",
  },
  "Ritmos de trabajo acelerado": {
    intervention: "Analizar los tiempos y ritmos de producción, identificar actividades que generan presión excesiva y establecer medidas de organización que permitan realizar las tareas sin exigencias desproporcionadas.",
    impact: "Disminuir la presión por tiempos de ejecución y favorecer un ritmo de trabajo adecuado.",
  },
  "Carga mental": {
    intervention: "Revisar la complejidad de las actividades, la cantidad de información que deben procesar los trabajadores y las exigencias de atención y concentración. Implementar mejoras en los procesos, herramientas y distribución de responsabilidades.",
    impact: "Reducir la sobrecarga mental y facilitar la ejecución de las actividades laborales.",
  },
  "Cargas psicológicas emocionales": {
    intervention: "Identificar los puestos y actividades que implican exposición constante a situaciones emocionalmente demandantes. Establecer medidas de apoyo, capacitación y mecanismos de atención para los trabajadores expuestos.",
    impact: "Fortalecer los recursos de afrontamiento y reducir el impacto de las exigencias emocionales del trabajo.",
  },
  "Cargas de alta responsabilidad": {
    intervention: "Revisar las responsabilidades asignadas, los niveles de autoridad y los recursos disponibles para cumplir las funciones. Asegurar que las responsabilidades correspondan con las facultades y herramientas proporcionadas.",
    impact: "Mejorar la correspondencia entre responsabilidades, autoridad y recursos disponibles.",
  },
  "Cargas contradictorias o inconsistentes": {
    intervention: "Revisar instrucciones, procedimientos y prioridades de trabajo para eliminar indicaciones contradictorias. Establecer canales de comunicación y criterios claros para resolver conflictos de instrucciones.",
    impact: "Reducir la confusión operativa y proporcionar mayor claridad en la ejecución de las actividades.",
  },
  "Falta de control y autonomía sobre el trabajo": {
    intervention: "Promover la participación de los trabajadores en la organización de sus actividades, establecer márgenes razonables de autonomía y considerar sus propuestas de mejora en los procesos.",
    impact: "Incrementar la participación, autonomía y capacidad de decisión de los trabajadores.",
  },
  "Limitada o nula posibilidad de desarrollo": {
    intervention: "Identificar oportunidades de aprendizaje, crecimiento y movilidad interna. Diseñar acciones de capacitación y desarrollo de competencias relacionadas con las funciones y posibilidades de crecimiento.",
    impact: "Fortalecer las oportunidades de desarrollo profesional y la adquisición de nuevas competencias.",
  },
  "Insuficiente participación y manejo del cambio": {
    intervention: "Establecer mecanismos de comunicación y consulta para informar oportunamente los cambios organizacionales, escuchar las inquietudes del personal e incorporar su participación cuando corresponda.",
    impact: "Mejorar la adaptación a los cambios y disminuir la incertidumbre organizacional.",
  },
  "Limitada o inexistente capacitación": {
    intervention: "Identificar las necesidades de capacitación de los puestos afectados y desarrollar programas de formación que permitan fortalecer los conocimientos, habilidades y competencias requeridas.",
    impact: "Mejorar las competencias laborales y proporcionar herramientas para realizar adecuadamente las tareas.",
  },
  "Jornadas de trabajo extensas": {
    intervention: "Revisar la distribución de jornadas, horarios y cargas de trabajo para identificar extensiones recurrentes. Implementar medidas de organización que favorezcan el cumplimiento de los límites legales y los periodos de descanso.",
    impact: "Favorecer jornadas de trabajo adecuadas, reducir la fatiga y mejorar la recuperación física y mental.",
  },
  "Influencia del trabajo fuera del centro laboral": {
    intervention: "Revisar las prácticas de comunicación y asignación de actividades fuera de la jornada laboral. Establecer criterios para evitar que las responsabilidades laborales interfieran innecesariamente con el tiempo personal.",
    impact: "Mejorar el equilibrio entre las responsabilidades laborales y la vida personal.",
  },
  "Influencia de las responsabilidades familiares": {
    intervention: "Identificar condiciones organizacionales que dificulten la conciliación entre el trabajo y las responsabilidades familiares. Evaluar alternativas de organización y comunicación que permitan atender estas situaciones.",
    impact: "Favorecer la conciliación entre la vida laboral y familiar.",
  },
  "Escasa claridad de funciones": {
    intervention: "Actualizar y comunicar descripciones de puesto, responsabilidades, líneas de autoridad y procedimientos. Asegurar que los trabajadores conozcan las funciones y expectativas de su puesto.",
    impact: "Incrementar la claridad de funciones y reducir conflictos derivados de la ambigüedad de responsabilidades.",
  },
  "Características del liderazgo": {
    intervention: "Fortalecer las competencias de liderazgo de los mandos mediante capacitación en comunicación, manejo de personal, retroalimentación, resolución de conflictos y trato respetuoso.",
    impact: "Promover estilos de liderazgo adecuados y mejorar la relación entre responsables y colaboradores.",
  },
  "Relaciones sociales en el trabajo": {
    intervention: "Implementar acciones para fortalecer la comunicación, colaboración y respeto entre compañeros. Establecer mecanismos para atender conflictos y promover una convivencia laboral favorable.",
    impact: "Mejorar la convivencia, cooperación y relaciones interpersonales en los equipos de trabajo.",
  },
  "Deficiente relación con los colaboradores que supervisa": {
    intervention: "Capacitar a los responsables de personal en supervisión efectiva, comunicación, asignación de tareas, retroalimentación y manejo respetuoso de sus equipos.",
    impact: "Fortalecer las relaciones entre supervisores y colaboradores y mejorar la gestión de los equipos de trabajo.",
  },
  "Violencia laboral": {
    intervention: "Establecer y reforzar mecanismos de prevención, atención y seguimiento de quejas relacionadas con violencia laboral. Difundir las políticas de prevención, garantizar canales de comunicación confidenciales y atender los casos mediante procedimientos imparciales.",
    impact: "Prevenir conductas de violencia laboral, fortalecer un ambiente de respeto y garantizar mecanismos adecuados de atención.",
  },
  "Escasa o nula retroalimentación del desempeño": {
    intervention: "Implementar mecanismos periódicos de retroalimentación para comunicar resultados, reconocer fortalezas e identificar oportunidades de mejora en el desempeño.",
    impact: "Mejorar la comunicación sobre el desempeño y orientar a los trabajadores hacia el cumplimiento de sus objetivos.",
  },
  "Escaso o nulo reconocimiento y compensación": {
    intervention: "Revisar los mecanismos de reconocimiento al desempeño y establecer criterios claros, objetivos y transparentes para valorar las contribuciones de los trabajadores.",
    impact: "Fortalecer la percepción de reconocimiento, valoración y justicia organizacional.",
  },
  "Limitado sentido de pertenencia": {
    intervention: "Desarrollar acciones de integración, comunicación institucional y participación que fortalezcan la identificación de los trabajadores con la organización.",
    impact: "Incrementar el sentido de pertenencia y la vinculación de los trabajadores con la empresa.",
  },
  "Inestabilidad laboral": {
    intervention: "Fortalecer la comunicación sobre condiciones laborales, cambios organizacionales y expectativas de continuidad. Revisar las prácticas de contratación y los mecanismos de información al personal.",
    impact: "Reducir la incertidumbre laboral y mejorar la percepción de estabilidad y confianza organizacional.",
  },
};
const PREVENTIVE_ACTIONS: Record<string, { intervention: string; impact: string }> = {
  "Condiciones en el ambiente de trabajo": {
    intervention: "Protocolos de Seguridad e Higiene: Actualizar los programas de mantenimiento preventivo y realizar inspecciones periódicas de orden, limpieza, ergonomía, iluminación y ventilación.",
    impact: "Reducción de la fatiga física y prevención de incidentes o accidentes laborales asociados a condiciones ambientales deficientes.",
  },
  "Cargas cuantitativas": {
    intervention: "Balanceo de Cargas: Revisar la distribución de tareas frente a la capacidad instalada real para equilibrar el volumen de trabajo por puesto.",
    impact: "Disminución del agotamiento físico y mental, evitando cuellos de botella y retrasos operativos.",
  },
  "Ritmos de trabajo acelerado": {
    intervention: "Planeación y Pausas Activas: Ajustar los tiempos estándar de operación e implementar pausas activas programadas durante picos de demanda.",
    impact: "Prevención de errores operativos por estrés agudo y reducción de la fatiga acumulada.",
  },
  "Carga mental": {
    intervention: "Estandarización de Procesos: Simplificar formatos, implementar ayudas visuales y otorgar tiempos de recuperación cognitiva en actividades de alta concentración.",
    impact: "Menor desgaste mental, mayor precisión en la ejecución y reducción de fatiga cognitiva.",
  },
  "Cargas psicológicas emocionales": {
    intervention: "Contención y Manejo Emocional: Impartir talleres de inteligencia emocional, manejo del estrés y atención al cliente/usuarios difíciles dirigidos al personal.",
    impact: "Prevención del desgaste emocional (burnout) y fortalecimiento de herramientas de afrontamiento.",
  },
  "Cargas de alta responsabilidad": {
    intervention: "Soporte y Protocolos de Decisión: Establecer matrices claras de escalamiento y respaldo técnico para decisiones críticas que impacten seguridad o resultados.",
    impact: "Reducción de la ansiedad laboral y mayor seguridad en la toma de decisiones operativas.",
  },
  "Cargas contradictorias o inconsistentes": {
    intervention: "Alineación de Instrucciones: Unificar los canales de mando y establecer prioridades semanales por escrito para evitar órdenes encontradas.",
    impact: "Eliminación de retrabajos, reducción de confusión operativa y mejora en la eficiencia del equipo.",
  },
  "Falta de control y autonomía sobre el trabajo": {
    intervention: "Círculos de Participación: Crear espacios periódicos donde los colaboradores participen en la organización de sus tareas y propongan mejoras a sus métodos de trabajo.",
    impact: "Incremento en el empoderamiento, la iniciativa y la satisfacción con el desempeño diario.",
  },
  "Limitada o nula posibilidad de desarrollo": {
    intervention: "Rutas de Crecimiento Interno: Difundir vacantes internas, criterios de promoción y planes de desarrollo profesional accesibles para el personal.",
    impact: "Mayor retención de talento y aumento de la motivación a mediano y largo plazo.",
  },
  "Insuficiente participación y manejo del cambio": {
    intervention: "Comunicación Anticipada del Cambio: Implementar sesiones informativas previas a modificaciones en procesos, herramientas o políticas, abriendo canales para dudas y sugerencias.",
    impact: "Reducción de la resistencia al cambio y mayor adaptabilidad organizacional.",
  },
  "Limitada o inexistente capacitación": {
    intervention: "Diagnóstico y Plan de Capacitación (DNC): Actualizar el programa de formación técnica y de inducción para asegurar que la capacitación sea acorde a las tareas encomendadas.",
    impact: "Incremento en la competencia laboral, menor curva de aprendizaje y reducción de errores por desconocimiento.",
  },
  "Jornadas de trabajo extensas": {
    intervention: "Control de Horarios: Auditar los registros de asistencia y programar relevos o tiempos de descanso obligatorios para respetar las jornadas regulares de la LFT.",
    impact: "Disminución del ausentismo y prevención de fatiga crónica derivada de jornadas prolongadas.",
  },
  "Influencia del trabajo fuera del centro laboral": {
    intervention: "Política de Desconexión Digital: Difundir y aplicar lineamientos que restrinjan llamadas, mensajes o correos laborales fuera de horario y en días de descanso.",
    impact: "Mejora en la recuperación física y mental del personal fuera de su jornada laboral.",
  },
  "Influencia de las responsabilidades familiares": {
    intervention: "Conciliación Vida-Trabajo: Evaluar esquemas de flexibilidad programada, permisos justificados o convenios de apoyo familiar aplicables.",
    impact: "Reducción del estrés extralaboral, menor rotación y mayor compromiso con la empresa.",
  },
  "Escasa claridad de funciones": {
    intervention: "Actualización de Perfiles de Puesto: Revisar, entregar y explicar de forma individual las descripciones de puesto, alcances y entregables al personal.",
    impact: "Eliminación de ambigüedad de rol y mayor alineación entre expectativas y resultados.",
  },
  "Características del liderazgo": {
    intervention: "Formación en Liderazgo Positivo: Impartir talleres de comunicación asertiva, gestión de equipos y retroalimentación constructiva a supervisores y mandos medios.",
    impact: "Construcción de un estilo de mando basado en el respeto, la claridad y el apoyo social.",
  },
  "Relaciones sociales en el trabajo": {
    intervention: "Integración y Trabajo en Equipo: Realizar dinámicas de integración, talleres de comunicación colaborativa y actividades culturales o deportivas.",
    impact: "Fortalecimiento de la cohesión grupal y creación de redes de apoyo mutuo entre compañeros.",
  },
  "Deficiente relación con los colaboradores que supervisa": {
    intervention: "Coaching para Mandos Medios: Implementar sesiones de acompañamiento y evaluación 360° para líderes, enfocadas en escucha activa y resolución de conflictos.",
    impact: "Mejora en la confianza vertical y disminución de fricciones entre supervisores y equipos operativos.",
  },
  "Violencia laboral": {
    intervention: "Sensibilización y Difusión de Protocolos: Impartir pláticas preventivas sobre trato digno y límites profesionales, reforzando la visibilidad del mecanismo confidencial de quejas.",
    impact: "Prevención de conductas de hostigamiento o malos tratos y fortalecimiento de la seguridad psicológica.",
  },
  "Escasa o nula retroalimentación del desempeño": {
    intervention: "Sesiones Periódicas de Retroalimentación: Establecer reuniones breves y estructuradas (trimestrales o semestrales) para revisar avances, aciertos y áreas de mejora.",
    impact: "Mayor claridad sobre el rendimiento individual y corrección oportuna de desviaciones operativas.",
  },
  "Escaso o nulo reconocimiento y compensación": {
    intervention: "Programas de Reconocimiento: Implementar esquemas de reconocimiento no económico (menciones, empleado del mes, incentivos por cumplimiento) y transparentar criterios de compensación.",
    impact: "Incremento en la motivación, el esfuerzo discrecional y la valoración del trabajo realizado.",
  },
  "Limitado sentido de pertenencia": {
    intervention: "Cultura e Identidad Corporativa: Reforzar la comunicación de logros colectivos, valores institucionales y eventos de integración para el personal.",
    impact: "Aumento del orgullo de pertenencia, lealtad organizacional y disminución de la rotación temprana.",
  },
  "Inestabilidad laboral": {
    intervention: "Transparencia Contractual: Comunicar con claridad las condiciones de contratación, criterios de renovación o permanencia y el panorama general del centro de trabajo.",
    impact: "Reducción de la incertidumbre laboral y disminución de la ansiedad asociada a la permanencia en el puesto.",
  },
};
const STATUS: Record<string, string> = { completed: "Completa", partial: "Parcial", pending: "Sin responder",
  not_assigned: "No asignada", not_selected: "No seleccionado en la muestra" };
const date = (iso: string | null) => iso ? new Date(iso).toLocaleDateString("es-MX", { timeZone: "America/Hermosillo" }) : "No registrada";
const longDate = (iso: string | null) => iso
  ? new Date(iso).toLocaleDateString("es-MX", { day: "numeric", month: "long", year: "numeric", timeZone: "America/Hermosillo" })
  : null;
function normalizeDynamicText(value: string) {
  const cleanValue = (value || "").trim().replace(/\s+/g, " ");
  if (!cleanValue) return "No registrado";
  const hasLowercase = /[a-záéíóúüñ]/.test(cleanValue);
  const hasUppercase = /[A-ZÁÉÍÓÚÜÑ]/.test(cleanValue);
  if (hasUppercase && !hasLowercase) {
    return cleanValue
      .toLocaleLowerCase("es-MX")
      .replace(/[a-záéíóúüñ]+/gi, (word) => {
        if (word.length <= 3) return word.toLocaleUpperCase("es-MX");
        return `${word.charAt(0).toLocaleUpperCase("es-MX")}${word.slice(1)}`;
      });
  }
  return cleanValue;
}
type Cell = { text: string; level?: RiskLevel; bold?: boolean; center?: boolean; background?: ReturnType<typeof rgb>; color?: ReturnType<typeof rgb>; indent?: number; section?: boolean };

/** Letter-size layout, repeated table headers, complete rows and dynamic page numbers. */
class Layout {
  page!: PDFPage;
  y = 0;
  readonly width = 498.6141732283464;
  readonly left = 56.69291338582678;
  /** Reserva inferior para pie (logo, marca, folio y páginas). */
  readonly bottom = 72;
  constructor(readonly doc: PDFDocument, readonly regular: PDFFont, readonly bold: PDFFont, readonly italic: PDFFont) { this.newPage(); }
  newPage() { this.page = this.doc.addPage([612, 792]); this.y = 752; }
  ensure(height: number) { if (this.y - height < this.bottom) this.newPage(); }
  clean(value: string) { return value.normalize("NFC").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, ""); }
  wrap(text: string, width: number, size: number, font = this.regular): string[] {
    const result: string[] = [];
    for (const paragraph of this.clean(text).split(/\r?\n/)) {
      let line = "";
      for (const word of paragraph.split(/\s+/).filter(Boolean)) {
        if (font.widthOfTextAtSize(line ? `${line} ${word}` : word, size) <= width) { line = line ? `${line} ${word}` : word; continue; }
        if (line) { result.push(line); line = ""; }
        for (const char of word) {
          if (font.widthOfTextAtSize(line + char, size) > width && line) { result.push(line); line = ""; }
          line += char;
        }
      }
      result.push(line);
    }
    return result;
  }
  text(text: string, options: { size?: number; bold?: boolean; italic?: boolean; justify?: boolean; color?: ReturnType<typeof rgb>; after?: number; keepTogether?: boolean; lineHeight?: number } = {}) {
    const size = options.size ?? 11, font = options.bold ? this.bold : options.italic ? this.italic : this.regular;
    const lines = this.wrap(text, this.width, size, font);
    const after = options.after ?? 7;
    const leading = size * (options.lineHeight ?? 1.2);
    // Evita dejar un párrafo partido con 1–2 líneas solas en la hoja siguiente.
    if (options.keepTogether) {
      const blockHeight = lines.length * leading + after;
      this.ensure(Math.min(blockHeight, 680));
    }
    for (const [index, line] of lines.entries()) {
      this.ensure(leading);
      const words = line.split(" ");
      if (options.justify && index < lines.length - 1 && words.length > 1) {
        const gap = (this.width - words.reduce((sum, word) => sum + font.widthOfTextAtSize(word, size), 0)) / (words.length - 1);
        let x = this.left;
        for (const word of words) { this.page.drawText(word, { x, y: this.y - size, size, font, color: options.color ?? INK }); x += font.widthOfTextAtSize(word, size) + gap; }
      } else this.page.drawText(line, { x: this.left, y: this.y - size, size, font, color: options.color ?? INK });
      this.y -= leading;
    }
    this.y -= after;
  }
  heading(text: string) { this.ensure(82); this.text(text.toLocaleUpperCase("es"), { size: 12, bold: true, color: BLUE, after: 17 }); }
  table(headers: string[], widths: number[], rows: Cell[][], options: { size?: number; zebra?: boolean; padding?: number; headerSize?: number; headerPadding?: number; after?: number; borderless?: boolean; inset?: number } = {}) {
    widths = widths.map(width => width * this.width / widths.reduce((sum, item) => sum + item, 0));
    const inset = options.inset ?? 8.5;
    const size = options.size ?? 7, lineHeight = size * 1.15;
    const headerSize = options.headerSize ?? size;
    const padding = options.padding ?? 14;
    const headerLines = headers.map((h, i) => this.wrap(h.toLocaleUpperCase("es"), widths[i] - inset * 2, headerSize, this.bold));
    const headerPadding = options.headerPadding ?? 17;
    const headerHeight = Math.max(...headerLines.map(l => l.length)) * headerSize * 1.15 + headerPadding;
    const header = () => {
      this.page.drawRectangle({ x: this.left, y: this.y - headerHeight, width: this.width, height: headerHeight, color: INK });
      let x = this.left;
      headerLines.forEach((lines, i) => { lines.forEach((line, j) => this.page.drawText(line, { x: x + (widths[i] - this.bold.widthOfTextAtSize(line, headerSize)) / 2, y: this.y - headerPadding / 2 - headerSize - j * headerSize * 1.15, size: headerSize, font: this.bold, color: WHITE })); x += widths[i]; });
      this.y -= headerHeight;
    };
    this.ensure(headerHeight + 45); header();
    rows.forEach((row, index) => {
      const rowWidths = row[0]?.section ? [this.width] : widths;
      const lines = row.map((cell, i) => this.wrap(cell.text, rowWidths[i] - inset * 2 - (cell.indent ?? 0), size, cell.level || cell.bold ? this.bold : this.regular));
      if (row[0]?.section && rows[index + 1]) {
        const nextHeight = Math.max(...rows[index + 1].map((cell, i) => this.wrap(cell.text, widths[i] - inset * 2, size, cell.bold ? this.bold : this.regular).length)) * lineHeight + padding;
        if (this.y - (Math.max(...lines.map(line => line.length)) * lineHeight + padding + nextHeight) < this.bottom) { this.newPage(); header(); }
      }
      let offset = 0;
      const totalLines = Math.max(1, ...lines.map(l => l.length));
      while (offset < totalLines) {
        const rowHeight = (totalLines - offset) * lineHeight + padding;
        if (rowHeight > this.y - this.bottom && rowHeight <= 712 - headerHeight) { this.newPage(); header(); }
        if (this.y - this.bottom < lineHeight + padding) { this.newPage(); header(); }
        const take = Math.min(totalLines - offset, Math.floor((this.y - this.bottom - padding) / lineHeight));
        const height = take * lineHeight + padding;
        let x = this.left;
        row.forEach((cell, i) => {
          const bg = cell.level ? RISK[cell.level] : cell.background ?? (options.zebra && index % 2 === 0 ? LIGHT : WHITE);
          this.page.drawRectangle({ x, y: this.y - height, width: rowWidths[i], height, color: bg,
            ...(options.zebra || options.borderless ? {} : { borderColor: LINE, borderWidth: 0.35 }) });
          lines[i].slice(offset, offset + take).forEach((line, j) => this.page.drawText(line, {
            x: cell.level || cell.center ? x + (rowWidths[i] - (cell.level || cell.bold ? this.bold : this.regular).widthOfTextAtSize(line, size)) / 2 : x + inset + (cell.indent ?? 0), y: this.y - size - padding / 2 - j * lineHeight, size, font: cell.level || cell.bold ? this.bold : this.regular,
            color: cell.level ? (cell.level !== "medio" ? WHITE : INK) : cell.color ?? INK,
          }));
          x += rowWidths[i];
        });
        this.y -= height; offset += take;
        if (offset < totalLines) { this.newPage(); header(); }
      }
    });
    this.y -= options.after ?? 23;
  }
}

export function reportAnswer(form: FormDefinition, question: FormQuestion, guide: ReportGuide): string {
  const answer = guide.answers[question.id];
  if (!answer) return "Sin respuesta";
  const options = question.options ?? (question.kind === "yesno" || form.scale === "yesno" ? YES_NO_OPTIONS : FREQUENCY_OPTIONS);
  return options.find(o => o.value === answer)?.label ?? answer;
}
export function reportItemPoints(form: FormDefinition, question: FormQuestion, guide: ReportGuide): number | null {
  if (question.number == null || !form.scoring) return null;
  const index = FREQUENCY_OPTIONS.findIndex(option => option.value === guide.answers[question.id]);
  if (index < 0) return null;
  return form.scoring.positiveItems.includes(question.number) ? index : 4 - index;
}

/** Orden oficial NOM-035 (categoría → dominio → dimensión), no por puntaje. */
export function buildReportHierarchy(guide: ReportGuide): {
  kind: "category" | "domain" | "dimension";
  name: string;
  domainName?: string;
  value: number;
  level?: RiskLevel;
  /** Números de ítem de la dimensión (solo aplica a `dimension`). */
  items?: number[];
}[] {
  const form = FORM_DEFINITIONS[guide.key];
  if (!guide.score || !form.scoring) return [];
  const categories = new Map((guide.score.categories ?? []).map(item => [item.key, item]));
  const domains = new Map((guide.score.domains ?? []).map(item => [item.key, item]));
  const points = new Map(form.sections.filter(section => isSectionVisible(section, guide.answers, form)).flatMap(section =>
    section.questions.map(question => [question.number, reportItemPoints(form, question, guide) ?? 0] as const)));
  const rows: ReturnType<typeof buildReportHierarchy> = [];
  for (const category of form.scoring.categories) {
    const result = categories.get(category.key);
    rows.push({ kind: "category", name: category.name, value: result?.value ?? 0, level: result?.level });
    for (const domain of category.domains) {
      const score = domains.get(domain.key);
      rows.push({ kind: "domain", name: domain.name, value: score?.value ?? 0, level: score?.level });
      for (const dimension of domain.dimensions) {
        rows.push({
          kind: "dimension",
          name: dimension.name,
          domainName: domain.name,
          value: dimension.items.reduce((total, item) => total + (points.get(item) ?? 0), 0),
          level: score?.level,
          items: dimension.items,
        });
      }
    }
  }
  return rows;
}

export async function renderIndividualReport(data: IndividualReportData): Promise<Uint8Array> {
  const doc = await PDFDocument.create(); doc.registerFontkit(fontkit);
  const [regularBytes, boldBytes] = await Promise.all([fs.readFile(path.join(process.cwd(), "assets/fonts/OpenSans-Regular.ttf")), fs.readFile(path.join(process.cwd(), "assets/fonts/OpenSans-SemiBold.ttf"))]);
  let regular = await doc.embedFont(StandardFonts.Helvetica), bold = await doc.embedFont(StandardFonts.HelveticaBold);
  let italic = await doc.embedFont(StandardFonts.HelveticaOblique);
  // Preserve names outside WinAnsi without losing the original's Helvetica layout for Spanish reports.
  try { regular.encodeText(JSON.stringify(data)); } catch {
    regular = await doc.embedFont(regularBytes, { subset: true }); bold = await doc.embedFont(boldBytes, { subset: true }); italic = regular;
  }
  const up = (value: string | number | null | undefined) => String(value ?? "").toLocaleUpperCase("es");
  const employeeName = up(data.employee.name);
  const companyName = up(data.company.name);
  doc.setTitle(`Reporte individual NOM-035 - ${employeeName} - ${data.year}`);
  doc.setAuthor(companyName); doc.setSubject(`Evaluaciones ${data.year}`);
  const pdf = new Layout(doc, regular, bold, italic);
  const risk = data.guides.find(g => g.key === data.riskGuide), clinical = data.guides.find(g => g.key === "nom035_guia1");
  const demographic = data.guides.find(g => g.key === "nom035_guia5");
  const final = risk?.score?.final;
  const violence = risk?.score?.domains?.find(d => d.key === "violencia");
  const affectedViolence = violence && ["alto", "muy_alto"].includes(violence.level);
  const binary = (value: boolean | undefined) => value == null ? "SIN RESULTADO DISPONIBLE" : value ? "SÍ DETECTADO" : "NO DETECTADO";
  const guideTitle = risk ? FORM_DEFINITIONS[risk.key].title : "Sin guía de riesgo disponible";

  pdf.text("REPORTE INDIVIDUAL NOM-035-STPS", { size: 20, bold: true, color: BLUE, after: 5 });
  pdf.text("FACTORES DE RIESGO PSICOSOCIAL EN EL TRABAJO", { size: 12, after: 3 });
  pdf.text("IDENTIFICACIÓN, ANÁLISIS Y PREVENCIÓN", { size: 12, italic: true, after: 4 });
  pdf.text(
    `Fecha de inicio de evaluación: ${up(date(data.evaluationStartedAt))} · Periodo ${data.year}`,
    { size: 11, color: MUTED, after: 6 },
  );
  pdf.text(`EMPRESA: ${companyName}`, { size: 11, after: 10 });
  pdf.text(employeeName, { size: 14, bold: true, color: BLUE, after: 4 });
  pdf.text(
    `Fecha de Aplicación: ${up(date(risk?.completedAt ?? clinical?.completedAt ?? null))}`,
    { size: 11, after: 4 },
  );
  const riskLabel = final ? up(REPORT_RISK_LABEL[final.level]) : "SIN RESULTADO";
  const riskGuideTag = risk?.key === "nom035_guia2" ? "Guía II" : risk?.key === "nom035_guia3" ? "Guía III" : "Guía II o III";
  const riskTitle = `Nivel de Riesgo (${riskGuideTag}): `;
  const riskTitleWidth = regular.widthOfTextAtSize(riskTitle, 11);
  pdf.page.drawText(riskTitle, { x: pdf.left, y: pdf.y - 11, size: 11, font: regular, color: INK });
  pdf.page.drawText(riskLabel, {
    x: pdf.left + riskTitleWidth,
    y: pdf.y - 11,
    size: 11,
    font: bold,
    color: final ? RISK[final.level] : MUTED,
  });
  const scoreLabel = `Carga de Puntaje: ${final?.value ?? "—"}`;
  pdf.page.drawText(scoreLabel, { x: pdf.left + pdf.width - regular.widthOfTextAtSize(scoreLabel, 11), y: pdf.y - 11, size: 11, font: regular, color: INK });
  pdf.y -= 11 * 1.2 + 4;
  pdf.text(`Presencia de Evento Traumático (Guía I): ${binary(clinical?.score?.traumaticEventReported)}`, { size: 11, after: 7 });
  {
    const violenceValue = binary(violence ? !!affectedViolence : undefined);
    const violenceLabel = "Presencia de Violencia Laboral: ";
    const violenceDetected = !!affectedViolence;
    pdf.ensure(11 * 1.2);
    pdf.page.drawText(violenceLabel, { x: pdf.left, y: pdf.y - 11, size: 11, font: regular, color: INK });
    pdf.page.drawText(violenceValue, {
      x: pdf.left + regular.widthOfTextAtSize(violenceLabel, 11),
      y: pdf.y - 11,
      size: 11,
      font: violenceDetected ? bold : regular,
      color: violenceDetected ? RISK.muy_alto : INK,
    });
    pdf.y -= 11 * 1.2 + 21;
  }
  pdf.heading("Perfil demográfico");
  if (demographic && ["completed", "partial"].includes(demographic.status)) {
    if (demographic.status === "partial") pdf.text("Ficha parcial: los campos pendientes se muestran sin respuesta.", { size: 11, color: MUTED });
    const form = FORM_DEFINITIONS.nom035_guia5;
    const fields = [["puesto", "Puesto"], ["edad", "Edad"], ["sexo", "Género"], ["tipo_contratacion", "Tipo de Contrato"],
      ["tipo_jornada", "Jornada"], ["rotacion_turnos", "¿Rota turnos?"], ["tiempo_experiencia", "Rango de Experiencia"],
      ["estado_civil", "Estado Civil"], ["nivel_estudios", "Nivel Educativo"], ["departamento", "Departamento"],
      ["tipo_puesto", "Tipo de Puesto"], ["tipo_personal", "Tipo de Personal"], ["tiempo_puesto", "Tiempo en el Puesto"]];
    const questions = form.sections.flatMap(section => section.questions);
    pdf.table(["Categoría demográfica", "Valor registrado"], [226, 274], fields.map(([id, label]) => [
      { text: label }, { text: up(reportAnswer(form, questions.find(question => question.id === id)!, demographic)) },
    ]), { zebra: true, size: 11, padding: 8.5, headerSize: 11, headerPadding: 8.5, after: 16 });
  } else pdf.text("Sin ficha demográfica disponible para este año.");

  // El resumen ejecutivo va solo en su propia hoja.
  pdf.newPage();
  pdf.y -= 60;
  pdf.text("RESUMEN EJECUTIVO", { size: 12, bold: true, color: BLUE, after: 7 });
  {
    const periodLabel = up(
      longDate(data.evaluationStartedAt)
      ?? longDate(risk?.completedAt ?? clinical?.completedAt ?? null)
      ?? String(data.year),
    );
    const appliedGuide = up(
      risk
        ? (risk.key === "nom035_guia2" ? "Guía de Referencia II" : "Guía de Referencia III")
        : guideTitle,
    );
    const summaryOpts = { size: 11, justify: true as const, after: 14, keepTogether: true };
    pdf.text(
      `El presente reporte contiene los resultados individuales de la evaluación de factores de riesgo psicosocial de ${employeeName}, correspondiente al periodo ${periodLabel}, en la empresa: ${companyName}.`,
      summaryOpts,
    );
    if (final) {
      pdf.text(
        `Se aplicó la ${appliedGuide}, mediante la cual se obtuvo un puntaje total de ${final.value}, correspondiente a un nivel de riesgo ${up(REPORT_RISK_LABEL[final.level])}. Los resultados representan la valoración de los factores de riesgo psicosocial identificados a partir de las respuestas proporcionadas por el trabajador. Su finalidad es orientar la prevención, el análisis de las condiciones de trabajo y la implementación de medidas de control.`,
        summaryOpts,
      );
    }
    if (affectedViolence && violence) {
      pdf.text(
        `Respecto al dominio de violencia, se identificó un nivel de riesgo ${up(REPORT_RISK_LABEL[violence.level])}, de acuerdo con las respuestas del instrumento aplicado. Los resultados permiten identificar indicadores relacionados con posibles situaciones de violencia laboral que requieren atención y seguimiento. La evaluación no constituye por sí misma una investigación ni una determinación definitiva sobre la existencia de acoso laboral, hostigamiento o conductas específicas. Recomendación: revisar las condiciones y situaciones identificadas, aplicando los mecanismos de atención y prevención establecidos por el centro de trabajo.`,
        summaryOpts,
      );
    }
    const traumaticEvent = clinical?.score?.traumaticEventReported
      ? "EVENTO TRAUMÁTICO SEVERO DETECTADO"
      : "EVENTO TRAUMÁTICO SEVERO NO DETECTADO";
    pdf.text(
      `En relación con la identificación de acontecimientos traumáticos severos, mediante la Guía de Referencia I, se obtuvo el siguiente resultado: ${traumaticEvent}. La identificación de un acontecimiento traumático severo no constituye por sí misma un diagnóstico de trastorno de estrés postraumático.`,
      { ...summaryOpts, after: 20 },
    );
  }
  pdf.newPage();
  // Escala la tabla para llenar la hoja sin pasarse a una segunda (Guía III ~40 filas).
  pdf.text("RESUMEN DE RESULTADOS POR CATEGORÍA, DOMINIO Y DIMENSIÓN", {
    size: 12, bold: true, color: BLUE, after: 6,
  });
  if (risk?.score) {
    const hierarchy = buildReportHierarchy(risk);
    const rows: Cell[][] = hierarchy.map(row => {
      const category = row.kind === "category";
      const domain = row.kind === "domain";
      const background = category ? INK : domain ? LIGHT : WHITE;
      const label = category ? "CATEGORÍA" : domain ? "DOMINIO" : "DIMENSIÓN";
      const indent = category ? 0 : domain ? 5 : 10;
      return [
        {
          text: `${label}: ${up(row.name)}`,
          bold: category || domain,
          background,
          color: category ? WHITE : MUTED,
          indent,
        },
        {
          text: row.items?.length ? row.items.join(", ") : "—",
          center: true,
          background,
          color: category ? WHITE : MUTED,
        },
        {
          text: row.value.toFixed(1),
          center: true,
          bold: category || domain,
          background,
          color: category ? WHITE : MUTED,
        },
        {
          text: row.level ? up(REPORT_RISK_LABEL[row.level]) : "SIN RESULTADO",
          level: row.level,
          center: true,
        },
      ];
    });
    const usable = pdf.y - pdf.bottom - 8;
    const sizes = [
      { size: 9.5, padding: 4.5, headerPadding: 6, inset: 6 },
      { size: 9, padding: 4, headerPadding: 5.5, inset: 5 },
      { size: 8.5, padding: 3.5, headerPadding: 5, inset: 4.5 },
      { size: 8, padding: 3, headerPadding: 4.5, inset: 4 },
      { size: 7.5, padding: 2.5, headerPadding: 4, inset: 3.5 },
    ] as const;
    const estimateHeight = (size: number, padding: number, headerPadding: number, inset: number) => {
      const widths = [292, 100, 48, 58].map((width) => width * pdf.width / 500);
      const headerLines = ["Categoría / Dominio / Dimensión", "Ítems", "Puntos", "Nivel"]
        .map((header, i) => pdf.wrap(header.toLocaleUpperCase("es"), widths[i] - inset * 2, size, bold));
      const headerHeight = Math.max(...headerLines.map((lines) => lines.length)) * size * 1.15 + headerPadding;
      const bodyHeight = rows.reduce((sum, row) => {
        const lineCounts = row.map((cell, i) =>
          pdf.wrap(cell.text, widths[i] - inset * 2 - (cell.indent ?? 0), size, cell.bold ? bold : regular).length);
        return sum + Math.max(1, ...lineCounts) * size * 1.15 + padding;
      }, 0);
      return headerHeight + bodyHeight;
    };
    const fit = sizes.find((candidate) =>
      estimateHeight(candidate.size, candidate.padding, candidate.headerPadding, candidate.inset) <= usable)
      ?? sizes[sizes.length - 1];
    pdf.table(["Categoría / Dominio / Dimensión", "Ítems", "Puntos", "Nivel"], [292, 100, 48, 58], rows, {
      size: fit.size,
      padding: fit.padding,
      headerSize: fit.size,
      headerPadding: fit.headerPadding,
      inset: fit.inset,
      after: 4,
    });
  } else {
    pdf.text("Sin resultados completos para el desglose por categoría, dominio y dimensión.");
  }

  pdf.newPage();
  pdf.heading("Guías de referencia");
  for (const guide of data.guides.filter(g => g.key !== "nom035_guia5")) {
    const form = FORM_DEFINITIONS[guide.key];
    pdf.ensure(140);
    pdf.heading(guide.key === "nom035_guia1" ? "Guía I: Acontecimientos traumáticos severos" : `Guía ${guide.key === "nom035_guia2" ? "II" : "III"}: Factores de riesgo psicosocial`);
    if (!["completed", "partial"].includes(guide.status)) {
      pdf.text(`No se incluyen respuestas: ${up(STATUS[guide.status] ?? "sin datos")}.`); continue;
    }
    if (guide.status === "partial") pdf.text("Evaluación parcial. Los puntajes por respuesta no constituyen una calificación final.", { size: 11 });
    // Mismo recorrido que al contestar: secciones visibles + todas sus preguntas, en orden de definición.
    const sectionNames: Record<string, string> = guide.key === "nom035_guia3" ? {
      b1: "Condiciones ambientales", b2: "Cantidad y ritmo de trabajo", b3: "Esfuerzo mental", b4: "Actividades y responsabilidades",
      b5: "Jornada de trabajo", b6: "Decisiones en el trabajo", b7: "Cambios en el trabajo", b8: "Capacitación e información",
      b9: "Jefes", b10: "Relaciones con compañeros", b11: "Rendimiento, reconocimiento, pertenencia y estabilidad", b12: "Violencia laboral",
      filtro_clientes: "Atención a clientes y usuarios", clientes: "Atención a clientes y usuarios",
      filtro_jefe: "Actitudes de personas supervisadas", jefe: "Actitudes de personas supervisadas",
    } : guide.key === "nom035_guia2" ? {
      b1: "Condiciones, cantidad y ritmo de trabajo", b2: "Actividades y responsabilidades", b3: "Jornada y responsabilidades familiares",
      b4: "Decisiones en el trabajo", b5: "Capacitación e información", b6: "Relaciones con compañeros y jefe",
      filtro_clientes: "Atención a clientes y usuarios", clientes: "Atención a clientes y usuarios",
      filtro_jefe: "Actitudes de personas supervisadas", jefe: "Actitudes de personas supervisadas",
    } : {};
    const rows: Cell[][] = [];
    let sequential = 0;
    for (const section of form.sections) {
      if (!isSectionVisible(section, guide.answers, form)) continue;
      if (!section.questions.length) continue;
      rows.push([{
        text: up(section.title || sectionNames[section.id] || "Preguntas"),
        section: true, bold: true, center: true, background: LIGHT,
      }]);
      for (const question of section.questions) {
        sequential += 1;
        const row: Cell[] = [
          { text: question.number != null ? String(question.number) : String(sequential), center: true },
          { text: question.text },
          { text: up(reportAnswer(form, question, guide)), center: guide.key === "nom035_guia1" },
        ];
        if (form.scoring) {
          row.push({ text: reportItemPoints(form, question, guide)?.toString() ?? "—", center: true });
        }
        rows.push(row);
      }
    }
    pdf.table(form.scoring ? ["ID", "Pregunta / Rubro", "Respuesta", "Pts"] : ["ID", "Pregunta / Sección", "Respuesta"],
      form.scoring ? [28, 340, 96, 36] : [28, 390, 82], rows, { size: 11, padding: 7, headerSize: 11, headerPadding: 8, inset: 4 });
  }

  const guia5 = FORM_DEFINITIONS.nom035_guia5;
  const guia5Questions = guia5.sections.flatMap((section) => section.questions);
  const demAnswer = (id: string): string | null => {
    if (!demographic || !["completed", "partial"].includes(demographic.status)) return null;
    const question = guia5Questions.find((item) => item.id === id);
    if (!question) return null;
    const value = reportAnswer(guia5, question, demographic);
    return !value || value === "Sin respuesta" ? null : up(value);
  };
  const downloadDate = up(longDate(data.generatedAt) ?? date(data.generatedAt));
  const puestoLabel = demAnswer("puesto");
  const departamentoLabel = demAnswer("departamento");
  const representativeName = data.company.employerRepresentative?.trim()
    ? up(data.company.employerRepresentative)
    : null;
  const needsReferral = Boolean(
    clinical?.score?.requiresClinicalAssessment
    || (final && ["alto", "muy_alto"].includes(final.level))
    || affectedViolence,
  );
  const referralStatus = (data.referral.status ?? data.referralStatus ?? "").trim();
  const acceptedReferral = ["Canalizado", "En atención", "Alta", "Seguimiento"].includes(referralStatus);
  const motivoParts: string[] = [];
  if (clinical?.score?.requiresClinicalAssessment) motivoParts.push("acontecimientos traumáticos severos (Guía I)");
  if (final && ["alto", "muy_alto"].includes(final.level)) {
    motivoParts.push(`nivel de riesgo ${REPORT_RISK_LABEL[final.level].toLowerCase()} en ${risk?.key === "nom035_guia2" ? "Guía II" : "Guía III"}`);
  }
  if (affectedViolence && violence) {
    motivoParts.push(`violencia laboral en nivel ${REPORT_RISK_LABEL[violence.level].toLowerCase()}`);
  }
  const motivoCanalizacion = motivoParts.length
    ? motivoParts.join("; ")
    : "los hallazgos de la evaluación individual";
  const guiaIResult = clinical?.score?.traumaticEventReported
    ? "EVENTO TRAUMÁTICO SEVERO DETECTADO"
    : clinical?.score
      ? "EVENTO TRAUMÁTICO SEVERO NO DETECTADO"
      : "SIN RESULTADO DISPONIBLE";
  const guiaRiskResult = final
    ? `${risk?.key === "nom035_guia2" ? "Guía II" : "Guía III"}: ${up(REPORT_RISK_LABEL[final.level])} (${final.value} puntos)`
    : `${risk ? (risk.key === "nom035_guia2" ? "Guía II" : "Guía III") : "Guía II/III"}: SIN RESULTADO DISPONIBLE`;
  const manifestationAccepted =
    "Manifiesto que fui informado sobre los motivos de la canalización y la importancia de recibir una valoración psicológica profesional. Asimismo, expreso mi conformidad para recibir los datos y medios proporcionados por la empresa a fin de facilitar mi acceso a dicha atención.";
  const manifestationDeclined =
    "Manifiesto que fui informado sobre los motivos de la canalización, la importancia de recibir una valoración psicológica profesional y los medios de atención que la empresa pone a mi disposición. Sin embargo, por decisión personal, expreso que por el momento no deseo recibir dicha atención. Reconozco que he recibido la información correspondiente y que puedo solicitar orientación sobre las alternativas de atención disponibles.";
  const manifestationText = acceptedReferral ? manifestationAccepted : null;
  const psychologistName = data.referral.psychologistName?.trim() ? up(data.referral.psychologistName) : null;
  const psychologistAddress = data.referral.psychologistAddress?.trim() ? up(data.referral.psychologistAddress) : null;
  const psychologistContact = data.referral.psychologistContact?.trim() ? up(data.referral.psychologistContact) : null;
  const proposedAttention = data.referral.proposedAt
    ? up(longDate(data.referral.proposedAt) ?? date(data.referral.proposedAt))
    : null;
  const body = { size: 9.5, justify: true as const, after: 7, keepTogether: true };
  const bullet = { size: 9.5, after: 4 };
  /** Etiqueta + valor, o línea completa al resto del ancho si no hay dato. */
  const fieldLine = (label: string, value: string | null, after = 4) => {
    const size = 9.5;
    const prefix = `• ${label}: `;
    const prefixWidth = regular.widthOfTextAtSize(prefix, size);
    if (value) {
      pdf.text(`${prefix}${value}`, { size, after });
      return;
    }
    pdf.ensure(size * 1.2 + after);
    const y = pdf.y - size;
    pdf.page.drawText(prefix, { x: pdf.left, y, size, font: regular, color: INK });
    pdf.page.drawLine({
      start: { x: pdf.left + prefixWidth, y: y - 1 },
      end: { x: pdf.left + pdf.width, y: y - 1 },
      thickness: 0.7,
      color: MUTED,
    });
    pdf.y -= size * 1.2 + after;
  };

  pdf.newPage();
  pdf.text("AVISO DE CONFIDENCIALIDAD Y USO DE LA INFORMACIÓN", {
    size: 12, bold: true, color: BLUE, after: 14, lineHeight: 1.55,
  });
  pdf.text(
    `${companyName} informa que la información contenida en este reporte corresponde a los resultados individuales de las guías de referencia y las respuestas proporcionadas por el trabajador, realizada conforme a la NOM-035-STPS.`,
    { size: 11, justify: true, after: 12 },
  );
  pdf.text(
    "Estos resultados tienen como finalidad contribuir a la prevención, análisis, retroalimentación y seguimiento de las condiciones relacionadas con el entorno laboral.",
    { size: 11, justify: true, after: 12 },
  );
  pdf.text(
    `${companyName} se compromete a tratar esta información de manera confidencial y restringir su acceso únicamente al personal autorizado, de conformidad con las disposiciones aplicables en materia de protección de datos personales.`,
    { size: 11, justify: true, after: 22 },
  );
  pdf.text("PLATAFORMA TECNOLÓGICA", { size: 12, bold: true, color: BLUE, after: 14 });
  pdf.text(
    "Los datos y resultados contenidos en el presente reporte fueron procesados y generados mediante la Plataforma Gestiona Capital Humano, herramienta tecnológica especializada en la aplicación, evaluación y análisis de los cuestionarios de la NOM-035-STPS.",
    { size: 11, justify: true, after: 12 },
  );
  pdf.text(
    "La plataforma es desarrollada y administrada por Gestiona Capital Humano. Su utilización como herramienta tecnológica no implica que esta haya realizado directamente la aplicación de los cuestionarios, la prestación de servicios de consultoría o la interpretación profesional de los resultados.",
    { size: 11, justify: true, after: 18 },
  );
  pdf.text("Más información: www.gestionach.com", { size: 11, bold: true, color: BLUE, after: 22 });

  const signatureTable = () => {
    // Tabla 2×2: arriba espacio de firma, abajo datos (como en la plantilla del Doc).
    const inset = 10;
    const titleSize = 9;
    const infoSize = 8.5;
    const signHeight = 78;
    const infoLineGap = 13;
    const leftInfo = [employeeName, puestoLabel, downloadDate];
    const rightInfo = [representativeName, downloadDate];
    const infoLines = Math.max(leftInfo.filter(Boolean).length || 1, rightInfo.filter(Boolean).length || 1, 3);
    const infoHeight = 14 + infoLines * infoLineGap;
    const totalHeight = signHeight + infoHeight;
    const colWidth = pdf.width / 2;
    pdf.ensure(totalHeight + 8);

    const top = pdf.y;
    const mid = top - signHeight;
    const bottom = top - totalHeight;

    // Contorno + separadores (2 columnas × 2 filas).
    pdf.page.drawRectangle({
      x: pdf.left, y: bottom, width: pdf.width, height: totalHeight,
      borderColor: LINE, borderWidth: 0.9,
    });
    pdf.page.drawLine({
      start: { x: pdf.left + colWidth, y: top },
      end: { x: pdf.left + colWidth, y: bottom },
      thickness: 0.9,
      color: LINE,
    });
    pdf.page.drawLine({
      start: { x: pdf.left, y: mid },
      end: { x: pdf.left + pdf.width, y: mid },
      thickness: 0.9,
      color: LINE,
    });

    const titles = ["FIRMA TRABAJADOR", "FIRMA REPRESENTANTE DE LA EMPRESA"] as const;
    titles.forEach((label, index) => {
      const x = pdf.left + index * colWidth;
      pdf.page.drawText(label, {
        x: x + (colWidth - bold.widthOfTextAtSize(label, titleSize)) / 2,
        y: top - 16 - titleSize / 2,
        size: titleSize,
        font: bold,
        color: INK,
      });
    });

    const fillInfo = (x: number, lines: Array<string | null>) => {
      let y = mid - 12;
      for (const value of lines) {
        if (!value) continue;
        const wrapped = pdf.wrap(value, colWidth - inset * 2, infoSize, bold);
        wrapped.forEach((line, j) => {
          pdf.page.drawText(line, {
            x: x + (colWidth - bold.widthOfTextAtSize(line, infoSize)) / 2,
            y: y - infoSize - j * infoSize * 1.15,
            size: infoSize,
            font: bold,
            color: INK,
          });
        });
        y -= infoLineGap * Math.max(1, wrapped.length);
      }
    };

    fillInfo(pdf.left, leftInfo);
    fillInfo(pdf.left + colWidth, rightInfo);
    pdf.y = bottom - 8;
  };

  signatureTable();

  // Hoja de notificación / canalización (sustituye el texto de la constancia y agrega lo faltante).
  pdf.newPage();
  pdf.text(
    "NOTIFICACIÓN DE RESULTADOS Y CANALIZACIÓN PARA ATENCIÓN PSICOLÓGICA",
    { size: 12, bold: true, color: BLUE, after: 14, lineHeight: 1.55 },
  );
  pdf.text(companyName, { size: 10, bold: true, after: 3 });
  pdf.text(`Fecha: ${downloadDate}`, { size: 9.5, after: 8 });

  const evaluationResults = () => {
    pdf.text("Resultados de la evaluación:", { size: 9.5, bold: true, after: 4 });
    pdf.text(`• Guía I: ${guiaIResult}`, bullet);
    if (affectedViolence && violence) {
      pdf.text(`• ${guiaRiskResult}`, bullet);
      pdf.text(`• Violencia: ${up(REPORT_RISK_LABEL[violence.level])}`, { ...bullet, after: 8 });
    } else {
      pdf.text(`• ${guiaRiskResult}`, { ...bullet, after: 8 });
    }
  };

  pdf.text("1. DATOS DEL TRABAJADOR", { size: 10, bold: true, color: BLUE, after: 5 });
  pdf.text(`• Nombre: ${employeeName}`, bullet);
  fieldLine("Puesto", puestoLabel);
  fieldLine("Área o departamento", departamentoLabel, 8);
  evaluationResults();

  pdf.text("2. CONSTANCIA DE RECEPCIÓN DE RESULTADOS", { size: 10, bold: true, color: BLUE, after: 5 });
  pdf.text(
    `Por medio de la presente, hago constar que recibí información y retroalimentación sobre los resultados de mi evaluación de factores de riesgo psicosocial, realizada conforme a la NOM-035-STPS.`,
    body,
  );
  pdf.text(
    "Asimismo, manifiesto que recibí una explicación sobre el significado de los resultados obtenidos y, en su caso, sobre las medidas de prevención, atención y seguimiento correspondientes.",
    body,
  );
  pdf.text(
    "La firma de este documento acredita únicamente la recepción de la información y la retroalimentación proporcionada. No implica conformidad con los resultados, aceptación de conclusiones sobre conductas específicas ni renuncia a derecho alguno.",
    { ...body, after: needsReferral ? 8 : 16 },
  );

  if (needsReferral) {
    pdf.text("3. ANTECEDENTES Y MOTIVO DE CANALIZACIÓN", { size: 10, bold: true, color: BLUE, after: 5 });
    pdf.text(
      `Derivado de los resultados obtenidos en la evaluación y de la entrevista individual de seguimiento, se identificaron elementos relacionados con ${motivoCanalizacion}.`,
      { ...body, after: 8 },
    );

    pdf.text("4. NOTIFICACIÓN Y MEDIOS DE ATENCIÓN", { size: 10, bold: true, color: BLUE, after: 5 });
    pdf.text(
      "En cumplimiento de las disposiciones aplicables de la NOM-035-STPS, la empresa informa al trabajador sobre la necesidad de recibir atención especializada y pone a su disposición los medios necesarios para facilitar su canalización con un profesional de la psicología.",
      body,
    );
    pdf.text(
      "La valoración profesional permitirá determinar si existe alguna afectación a su salud y, en su caso, establecer las recomendaciones de atención y seguimiento correspondientes.",
      body,
    );
    pdf.text("Datos para la canalización:", { size: 9.5, bold: true, after: 4 });
    fieldLine("Profesional o institución", psychologistName);
    fieldLine("Dirección o medio de atención", psychologistAddress);
    fieldLine("Fecha propuesta de atención", proposedAttention);
    fieldLine("Medio de contacto", psychologistContact);
    pdf.text(
      "La información relacionada con este proceso será tratada de manera confidencial y conforme a las disposiciones aplicables en materia de protección de datos personales.",
      { ...body, after: 8 },
    );

    pdf.text("5. MANIFESTACIÓN DEL TRABAJADOR RESPECTO A LA CANALIZACIÓN", { size: 10, bold: true, color: BLUE, after: 5 });
    pdf.text(
      "Después de recibir la información sobre el motivo de la canalización y los medios de atención disponibles, el trabajador manifiesta lo siguiente:",
      body,
    );
    if (manifestationText) {
      pdf.text(manifestationText, body);
    } else {
      pdf.text(`[ ] Acepto la canalización. ${manifestationAccepted}`, body);
      pdf.text(`[ ] No acepto canalización. ${manifestationDeclined}`, body);
    }
    pdf.text(
      "La firma de este apartado acredita que el trabajador fue informado sobre la canalización y los medios de atención disponibles. No representa por sí misma la aceptación de un tratamiento psicológico ni la autorización para compartir información clínica con la empresa.",
      body,
    );
    pdf.text(
      "La empresa continuará realizando las acciones de prevención, atención y seguimiento que correspondan, independientemente de la decisión del trabajador respecto a recibir atención psicológica.",
      { ...body, after: 12 },
    );
  }

  signatureTable();

  const logoBytes = await fs.readFile(path.join(process.cwd(), "assets/templates/logo.png"));
  const logo = await doc.embedPng(logoBytes);
  const advisorLogo = await embedAdvisorLogo(doc, data.advisorLogoUrl);
  const folio = `NOM035-${data.year}-${data.employee.id.replace(/-/g, "").slice(0, 10).toUpperCase()}${
    data.riskGuide === "nom035_guia2" ? "-II" : data.riskGuide === "nom035_guia3" ? "-III" : ""
  }`;
  const pages = doc.getPages();
  pages.forEach((page, index) => {
    // Pie: logo Gestiona + logo del asesor (si tiene); empresa, folio y página a la derecha.
    const logoHeight = 36;
    const logoWidth = (logo.width / logo.height) * logoHeight;
    page.drawImage(logo, {
      x: pdf.left,
      y: 28,
      width: logoWidth,
      height: logoHeight,
    });
    if (advisorLogo) {
      const advisorWidth = (advisorLogo.width / advisorLogo.height) * logoHeight;
      page.drawImage(advisorLogo, {
        x: pdf.left + logoWidth + 14,
        y: 28,
        width: advisorWidth,
        height: logoHeight,
      });
    }

    const pageLabel = `Página ${index + 1} de ${pages.length}`;
    const folioLabel = `Folio: ${folio}`;
    const companyFooter = pdf.wrap(companyName, 180, 9, bold)[0] ?? companyName;
    page.drawText(companyFooter, {
      x: pdf.left + pdf.width - bold.widthOfTextAtSize(companyFooter, 9),
      y: 56,
      size: 9,
      font: bold,
      color: MUTED,
    });
    page.drawText(folioLabel, {
      x: pdf.left + pdf.width - regular.widthOfTextAtSize(folioLabel, 8),
      y: 44,
      size: 8,
      font: regular,
      color: MUTED,
    });
    page.drawText(pageLabel, {
      x: pdf.left + pdf.width - regular.widthOfTextAtSize(pageLabel, 9),
      y: 32,
      size: 9,
      font: regular,
      color: MUTED,
    });
  });
  return doc.save();
}
