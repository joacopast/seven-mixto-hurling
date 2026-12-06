import ExcelJS from "exceljs";

const BRAND_GREEN = "FF123F2C";

/** Serializa filas a un .xlsx con encabezado estilizado, ancho de columna automático y filtros. */
export async function toXlsx(
  sheetName: string,
  headers: string[],
  rows: (string | number | null | undefined)[][],
): Promise<Uint8Array> {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet(sheetName, {
    views: [{ state: "frozen", ySplit: 1 }],
  });

  sheet.addRow(headers);
  const headerRow = sheet.getRow(1);
  headerRow.eachCell((cell) => {
    cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: BRAND_GREEN } };
    cell.alignment = { vertical: "middle" };
  });

  for (const row of rows) sheet.addRow(row.map((v) => v ?? ""));

  sheet.columns.forEach((col, i) => {
    let max = (headers[i] ?? "").length;
    for (const row of rows) {
      const len = row[i] == null ? 0 : String(row[i]).length;
      if (len > max) max = len;
    }
    col.width = Math.min(Math.max(max + 2, 10), 40);
  });

  if (headers.length > 0) {
    sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: headers.length } };
  }

  const buffer = await workbook.xlsx.writeBuffer();
  return new Uint8Array(buffer);
}

/** Paleta de colores pastel para que cada grupo/copa se distinga de un vistazo y se mantenga igual en toda la planilla. */
const GRID_PALETTE = [
  "FFB7D8A8", "FFF6E27A", "FFE57373", "FFAFC6E9", "FF8BE38B",
  "FFF2C185", "FF9B7FD4", "FF7FE0C8", "FFBFBFBF", "FFF49AC2",
  "FFD9B38C", "FF80CBC4", "FFE6B800", "FFC5A3FF", "FF90CAF9",
  "FFA5D6A7", "FFFFAB91", "FF81D4FA",
] as const;

/**
 * Grilla del fixture: dos columnas de etiqueta (código de tanda + horario),
 * una columna por cancha, una fila por tanda y una fila propia por cada
 * pausa (riego o cambio de fase) — imitando la planilla de planificación que
 * ya usa la organización. Cada partido se colorea según su grupo/copa
 * (mismo color en toda la fila de tandas) y trae el enfrentamiento más una
 * línea para el árbitro, pensado para imprimir.
 */
export async function toFixtureGridXlsx(
  fieldLabels: string[],
  rows: (
    | { kind: "match"; code: string; timeLabel: string; cells: ({ homeTeamName: string; awayTeamName: string; refereeName: string | null; colorKey: string } | null)[] }
    | { kind: "break"; code: string; timeLabel: string }
  )[],
): Promise<Uint8Array> {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("Fixture", { views: [{ state: "frozen", xSplit: 2, ySplit: 2 }] });

  const colorByKey = new Map<string, string>();
  const colorFor = (key: string): string => {
    let c = colorByKey.get(key);
    if (!c) {
      c = GRID_PALETTE[colorByKey.size % GRID_PALETTE.length]!;
      colorByKey.set(key, c);
    }
    return c;
  };

  const totalCols = 2 + fieldLabels.length;

  // Encabezado: fila 1 vacía (reservada, por si se quiere agrupar canchas a
  // mano más adelante) + fila 2 con el número de cancha.
  sheet.addRow(["", "", ...fieldLabels.map((_, i) => i + 1)]);
  sheet.addRow(["Tanda", "Hora", ...fieldLabels]);
  for (const row of [sheet.getRow(1), sheet.getRow(2)]) {
    row.eachCell({ includeEmpty: true }, (cell) => {
      cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
      cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: BRAND_GREEN } };
      cell.alignment = { vertical: "middle", horizontal: "center" };
    });
  }

  for (const row of rows) {
    if (row.kind === "break") {
      const excelRow = sheet.addRow([row.code, row.timeLabel]);
      sheet.mergeCells(excelRow.number, 3, excelRow.number, totalCols);
      const label = excelRow.getCell(3);
      label.value = row.code.toUpperCase();
      label.font = { bold: true };
      label.alignment = { vertical: "middle", horizontal: "center" };
      excelRow.eachCell({ includeEmpty: true }, (cell) => {
        cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFE0E0E0" } };
      });
      excelRow.getCell(1).font = { bold: true };
      continue;
    }

    const excelRow = sheet.addRow([
      row.code,
      row.timeLabel,
      ...row.cells.map((c) => (c ? `${c.homeTeamName} vs ${c.awayTeamName}\nÁrbitro: ${c.refereeName ?? "_______________"}` : "")),
    ]);
    excelRow.alignment = { wrapText: true, vertical: "middle" };
    excelRow.height = 32;
    excelRow.getCell(1).font = { bold: true };
    row.cells.forEach((c, i) => {
      if (!c) return;
      excelRow.getCell(3 + i).fill = { type: "pattern", pattern: "solid", fgColor: { argb: colorFor(c.colorKey) } };
      excelRow.getCell(3 + i).font = { bold: true };
    });
  }

  sheet.getColumn(1).width = 10;
  sheet.getColumn(2).width = 9;
  for (let i = 0; i < fieldLabels.length; i++) sheet.getColumn(i + 3).width = 26;

  const buffer = await workbook.xlsx.writeBuffer();
  return new Uint8Array(buffer);
}
