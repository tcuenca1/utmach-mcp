import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { detectDateConflict } from "../dist/evea/dates.js";
import { parseLocalDocument } from "../dist/evea/documents.js";
import {
  SUPPORTED_MATERIAL_MODNAMES,
  mapCourseModuleFiles,
  parseImscpStructure,
} from "../dist/evea/service.js";
import {
  parseAnticiparList,
  parseDetailHtml,
  parseHistoryHtml,
} from "../dist/siutmach/service.js";
import {
  normalizeSubjectName,
  parseNumericGrade,
} from "../dist/combined/service.js";
import { resolveSite, listAllSites } from "../dist/config/sites.js";

describe("EVEA date conflict detector", () => {
  it("detecta conflicto cuando la consigna menciona otra fecha", () => {
    const dueEpoch = Math.floor(new Date("2026-11-20T23:59:00Z").getTime() / 1000);
    const res = detectDateConflict(
      "Entregar el informe máximo el 18 de noviembre de 2026.",
      dueEpoch
    );
    assert.equal(res.hasConflict, true);
    assert.deepEqual(res.mentionedDates, ["2026-11-18"]);
    assert.ok(res.note?.includes("2026-11-18"));
  });

  it("no reporta conflicto cuando la fecha coincide con Moodle", () => {
    const dueEpoch = Math.floor(new Date(2026, 10, 20, 23, 59, 0).getTime() / 1000);
    const res = detectDateConflict("Fecha límite: 20/11/2026 antes de medianoche.", dueEpoch);
    assert.equal(res.hasConflict, false);
    assert.deepEqual(res.mentionedDates, ["2026-11-20"]);
  });

  it("detecta conflicto cuando Moodle no tiene fecha límite pero la consigna sí", () => {
    const res = detectDateConflict("Subir el documento el 10 de diciembre de 2026.", 0);
    assert.equal(res.hasConflict, true);
    assert.equal(res.moodleDueDate, null);
    assert.deepEqual(res.mentionedDates, ["2026-12-10"]);
  });
});

describe("SIUTMACH HTML parsers", () => {
  it("parsea lista de materias en curso (vernotaanticipar)", () => {
    const html = `
      <table class='ui-table ui-table-media' id='txttabla_1'>
        <tr><th>Periodo</th><th>Paralelo</th><th>Asignatura</th><th>Cred.</th><th>Hora</th><th>F.Obt.</th></tr>
        <tr>
          <td>SEP/26-ENE/27<input id='nombreasignatura_1' type='hidden' value='MATERIA DE PRUEBA I'/></td>
          <td>A DIU.</td>
          <td>MATERIA DE PRUEBA I <a onclick='verDetalles(1001,2002,3003,1)' class='verdetalle'>Ver Detalles</a></td>
          <td>0 / 3</td>
          <td>0 / 144</td>
          <td>1era</td>
        </tr>
      </table>
    `;
    const list = parseAnticiparList(html);
    assert.equal(list.length, 1);
    assert.equal(list[0].subject, "MATERIA DE PRUEBA I");
    assert.equal(list[0].period, "SEP/26-ENE/27");
    assert.deepEqual(list[0].detailParams, {
      distributivo: "1001",
      carcodigo: "2002",
      matcodigo: "3003",
    });
  });

  it("parsea detalle de parciales y componentes (verdetalleanticiparnota)", () => {
    const html = `
      <table><tr><td class="contenedor_img_small"><img src="data:image/jpeg;base64,AAA"></td><td>ING. DOCENTE DEMO</td></tr></table>
      <table class='ui-table' id='tablaparametros'>
        <tr>
          <th>PARCIAL</th><th>ID</th><th>Parámetro</th><th>Máx</th>
          <th>PARCIAL 1<div>ENTREGADO</div></th>
          <th>PARCIAL 2<div>PENDIENTE</div></th>
        </tr>
        <td>1, 2</td><td>N3:</td><td>Proyecto práctico</td><td>2</td><td>1.80</td><td>&nbsp;</td></tr>
        <td>1, 2</td><td>N6:</td><td>Evaluación sistemática</td><td>2</td><td>1.70</td><td>&nbsp;</td></tr>
        <tr><td colspan='4'><b>SUMA PARCIAL 70%</b></td><td><b>6.00</b></td><td>&nbsp;</td></tr>
        <tr><td colspan='4'><b>EXAMEN FINAL</b></td><td>2.90</td><td>&nbsp;</td></tr>
        <tr><td colspan='4'><b>NOTA FINAL</b></td><td><b>8.90</b></td><td>&nbsp;</td></tr>
      </table>
    `;
    const det = parseDetailHtml(html);
    assert.equal(det.teacher, "ING. DOCENTE DEMO");
    assert.equal(det.parcial1Status, "ENTREGADO");
    assert.equal(det.parcial2Status, "PENDIENTE");
    assert.equal(det.parcial1Process70, "6.00");
    assert.equal(det.parcial1Exam, "2.90");
    assert.equal(det.parcial1Final, "8.90");
    assert.equal(det.parcial2Final, null);
    assert.equal(det.components?.length, 2);
    assert.equal(det.components?.[0].code, "N3");
  });

  it("parsea progreso de malla e historial (vercalificacionescr)", () => {
    const html = `
      <img src="/siutmach/public/notas/curriculumacademico/progresomalla/malla/50/est/20/o/M/t/A/s/DIURNA">
      <img src="/siutmach/public/notas/curriculumacademico/progresomalla/malla/150/est/60/o/M/t/C/s/DIURNA">
      <img src="/siutmach/public/notas/curriculumacademico/progresomalla/malla/7200/est/2880/o/M/t/H/s/DIURNA">
      <h2>PRIMER</h2>
      <table class='ui-table ui-table-media'>
        <tr><th>Periodo</th><th>Par</th><th>Asig</th><th>Nota</th><th>Faltas</th><th>Est</th><th>Cred</th><th>Hora</th><th>F.Obt</th></tr>
        <tr>
          <td>ABR/24-AGO/24<input type='hidden' value='ALGORITMOS'/></td>
          <td>A DIU.</td>
          <td>ALGORITMOS</td>
          <td>9.25</td>
          <td>0.00</td>
          <td>APROBADA</td>
          <td>3 / 3</td>
          <td>144 / 144</td>
          <td>1era</td>
        </tr>
      </table>
    `;
    const parsed = parseHistoryHtml(html);
    assert.equal(parsed.progress.subjectsCompleted, 20);
    assert.equal(parsed.progress.subjectsTotal, 50);
    assert.equal(parsed.progress.creditsCompleted, 60);
    assert.equal(parsed.records.length, 1);
    assert.equal(parsed.records[0].level, "PRIMER");
    assert.equal(parsed.records[0].subject, "ALGORITMOS");
    assert.equal(parsed.records[0].finalGrade, "9.25");
  });
});

describe("Combined helpers & sites config", () => {
  it("normaliza nombres de asignaturas entre EVEA y SIUTMACH", () => {
    const evea = normalizeSubjectName("INGENIERÍA DE SOFTWARE II - SEXTO A DIURNA - DOCENTE DEMO");
    const siu = normalizeSubjectName("[ 6A - MATU. ] INGENIERÍA DE SOFTWARE II");
    assert.equal(evea, "ingenieria de software ii");
    assert.equal(siu, "ingenieria de software ii");
  });

  it("parsea notas con coma y punto decimal", () => {
    assert.equal(parseNumericGrade("7,53"), 7.53);
    assert.equal(parseNumericGrade("9.02"), 9.02);
    assert.equal(parseNumericGrade("-"), null);
    assert.equal(parseNumericGrade(null), null);
  });

  it("resuelve los 5 presets de instancias EVEA UTMACH", () => {
    const all = listAllSites();
    const aliases = all.map((s) => s.alias);
    for (const expected of ["presencial", "cec", "enlinea", "ir", "nivelacion"]) {
      assert.ok(aliases.includes(expected), `Falta preset ${expected}`);
    }
    assert.equal(
      resolveSite("presencial").baseUrl,
      "https://moodle.utmachala.edu.ec/cursosvirtuales"
    );
    assert.equal(resolveSite("cec").baseUrl, "https://eveacec.utmachala.edu.ec/main");
  });
});

describe("Disk cache with TTL", () => {
  it("almacena, lee desde caché y respeta refresh=true en directorio aislado", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "utmach-mcp-test-"));
    const prevEnv = process.env.UTMACH_DATA_DIR;
    process.env.UTMACH_DATA_DIR = tmpDir;
    try {
      const { withCache, clearCache } = await import("../dist/storage/cache.js");
      let calls = 0;
      const first = await withCache("unit_test_key", 60_000, false, async () => {
        calls++;
        return { ok: true, n: calls };
      });
      assert.equal(first.fromCache, false);
      assert.equal(first.data.n, 1);

      const second = await withCache("unit_test_key", 60_000, false, async () => {
        calls++;
        return { ok: true, n: calls };
      });
      assert.equal(second.fromCache, true);
      assert.equal(second.data.n, 1);

      const third = await withCache("unit_test_key", 60_000, true, async () => {
        calls++;
        return { ok: true, n: calls };
      });
      assert.equal(third.fromCache, false);
      assert.equal(third.data.n, 2);

      const cleared = clearCache();
      assert.ok(cleared.deletedFiles >= 1);
    } finally {
      if (prevEnv === undefined) delete process.env.UTMACH_DATA_DIR;
      else process.env.UTMACH_DATA_DIR = prevEnv;
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

describe("EVEA upload guardrails", () => {
  it("bloquea escritura por defecto cuando UTMACH_ALLOW_WRITE no está activo", async () => {
    const prev = process.env.UTMACH_ALLOW_WRITE;
    delete process.env.UTMACH_ALLOW_WRITE;
    try {
      const { isWriteEnabled, uploadEveaSubmission } = await import("../dist/evea/service.js");
      const { submitSiutmachSyllabusTracking } = await import("../dist/siutmach/service.js");
      assert.equal(isWriteEnabled(), false);
      await assert.rejects(
        () => uploadEveaSubmission({ assignId: 999999, filePath: "README.md" }),
        /UTMACH_ALLOW_WRITE/
      );
      await assert.rejects(
        () => submitSiutmachSyllabusTracking({ scodigo: 1, ccodigo: 1, complied: true }),
        /UTMACH_ALLOW_WRITE/
      );
    } finally {
      if (prev !== undefined) process.env.UTMACH_ALLOW_WRITE = prev;
    }
  });

  it("exige observación cuando complied=false en seguimiento de sílabo", async () => {
    const prev = process.env.UTMACH_ALLOW_WRITE;
    process.env.UTMACH_ALLOW_WRITE = "1";
    try {
      const { submitSiutmachSyllabusTracking } = await import("../dist/siutmach/service.js");
      await assert.rejects(
        () => submitSiutmachSyllabusTracking({ scodigo: 1, ccodigo: 1, complied: false }),
        /observación/i
      );
    } finally {
      if (prev === undefined) delete process.env.UTMACH_ALLOW_WRITE;
      else process.env.UTMACH_ALLOW_WRITE = prev;
    }
  });
});

describe("EVEA IMSCP materials & HTML parsing", () => {
  it("incluye imscp en los tipos de módulos soportados por evea_list_materials", () => {
    assert.ok(SUPPORTED_MATERIAL_MODNAMES.includes("imscp"));
  });

  it("ordena páginas IMSCP según structure, asigna títulos y filtra assets de eXeLearning", () => {
    const structure = JSON.stringify([
      {
        href: "index.html",
        title: "API REST - Clima",
        level: 0,
        subitems: [
          { href: "openweather.html", title: "OpenWeather", level: 1, subitems: [] },
          {
            href: "weatherstack.html",
            title: "WeatherStack",
            level: 1,
            subitems: [{ href: "reto.html", title: "Reto", level: 2, subitems: [] }],
          },
        ],
      },
    ]);

    const entries = parseImscpStructure(structure);
    assert.deepEqual(
      entries.map((e) => e.href),
      ["index.html", "openweather.html", "weatherstack.html", "reto.html"]
    );

    const files = mapCourseModuleFiles("imscp", [
      { type: "content", filename: "structure", filepath: "/", fileurl: null, content: structure },
      { type: "file", filename: "base.css", filepath: "/", fileurl: "https://example.edu/base.css", mimetype: "text/css" },
      { type: "file", filename: "exe_jquery.js", filepath: "/", fileurl: "https://example.edu/exe_jquery.js", mimetype: "application/javascript" },
      { type: "file", filename: "icon_bulb.png", filepath: "/", fileurl: "https://example.edu/icon_bulb.png", mimetype: "image/png" },
      { type: "file", filename: "exe_powered_logo.png", filepath: "/", fileurl: "https://example.edu/exe_powered_logo.png", mimetype: "image/png" },
      { type: "file", filename: "_intef_bg.png", filepath: "/", fileurl: "https://example.edu/_intef_bg.png", mimetype: "image/png" },
      { type: "file", filename: "_intef_menu.gif", filepath: "/", fileurl: "https://example.edu/_intef_menu.gif", mimetype: "image/gif" },
      { type: "file", filename: "img10.png", filepath: "/", fileurl: "https://example.edu/img10.png", mimetype: "image/png" },
      { type: "file", filename: "img2.png", filepath: "/", fileurl: "https://example.edu/img2.png", mimetype: "image/png" },
      { type: "file", filename: "img0.1.png", filepath: "/", fileurl: "https://example.edu/img0.1.png", mimetype: "image/png" },
      { type: "file", filename: "config.xml", filepath: "/", fileurl: "https://example.edu/config.xml", mimetype: "application/xml" },
      { type: "file", filename: "reto.html", filepath: "/", fileurl: "https://example.edu/reto.html", mimetype: "text/html" },
      { type: "file", filename: "guia.pdf", filepath: "/docs/", fileurl: "https://example.edu/docs/guia.pdf", mimetype: "application/pdf" },
      { type: "file", filename: "openweather.html", filepath: "/", fileurl: "https://example.edu/openweather.html", mimetype: "text/html" },
      { type: "file", filename: "index.html", filepath: "/", fileurl: "https://example.edu/index.html", mimetype: "text/html" },
      { type: "file", filename: "weatherstack.html", filepath: "/", fileurl: "https://example.edu/weatherstack.html", mimetype: "text/html" },
    ]);

    assert.deepEqual(
      files.map((f) => f.fileName),
      ["index.html", "openweather.html", "weatherstack.html", "reto.html", "guia.pdf", "img0.1.png", "img2.png", "img10.png"]
    );
    assert.equal(files[0].title, "API REST - Clima");
    assert.equal(files[3].title, "Reto");
    assert.equal(files[4].title, undefined);
  });

  it("hace fallback a HTMLs y documentos cuando un IMSCP no trae structure", () => {
    const files = mapCourseModuleFiles("imscp", [
      { type: "file", filename: "tema2.html", filepath: "/", fileurl: "https://example.edu/tema2.html" },
      { type: "file", filename: "base.css", filepath: "/", fileurl: "https://example.edu/base.css" },
      { type: "file", filename: "index.html", filepath: "/", fileurl: "https://example.edu/index.html" },
    ]);
    assert.deepEqual(
      files.map((f) => f.fileName),
      ["index.html", "tema2.html"]
    );
  });

  it("preserva enlaces url y omite entradas sin fileurl en otros módulos", () => {
    const urlFiles = mapCourseModuleFiles("url", [
      { type: "url", filename: "Enlace externo", fileurl: "https://example.org/doc" },
    ]);
    assert.equal(urlFiles.length, 1);
    assert.equal(urlFiles[0].fileUrl, "https://example.org/doc");

    const bookFiles = mapCourseModuleFiles("book", [
      { type: "content", filename: "structure", fileurl: null, content: "[]" },
      { type: "file", filename: "index.html", fileurl: "https://example.edu/book/1/index.html" },
    ]);
    assert.equal(bookFiles.length, 1);
    assert.equal(bookFiles[0].fileName, "index.html");
  });

  it("convierte páginas HTML estilo eXeLearning a Markdown limpio sin scripts ni estilos", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "utmach-mcp-html-"));
    try {
      const htmlPath = join(tmpDir, "ejercicio.html");
      writeFileSync(
        htmlPath,
        `<!DOCTYPE html>
        <html lang="es">
          <head>
            <title>Ejercicio #1 – Cliente REST</title>
            <style>.hidden { display: none; }</style>
            <script>console.log("ignore");</script>
          </head>
          <body>
            <script>document.body.className += " js";</script>
            <h1>Ejercicio #1 – Cliente REST</h1>
            <ol>
              <li>Abrir Node-RED</li>
              <li>Crear flujo HTTP</li>
            </ol>
            <p><img src="img0.1.png" alt="Flujo" /><img src="data:image/png;base64,AAA" /></p>
          </body>
        </html>`,
        "utf8"
      );

      const parsed = await parseLocalDocument(htmlPath);
      assert.equal(parsed.format, "html");
      assert.ok(parsed.content.includes("Ejercicio #1 – Cliente REST"));
      assert.ok(parsed.content.includes("Abrir Node-RED"));
      assert.ok(!parsed.content.includes("console.log"));
      assert.ok(!parsed.content.includes("document.body.className"));
      assert.ok(!parsed.content.includes("display: none"));
      assert.deepEqual(parsed.imageRefs, ["img0.1.png"]);

      const imgPath = join(tmpDir, "captura.png");
      writeFileSync(imgPath, Buffer.from([0x89, 0x50, 0x4e, 0x47]));
      const parsedImg = await parseLocalDocument(imgPath);
      assert.equal(parsedImg.format, "image");
      assert.equal(parsedImg.localPath, imgPath);
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

describe("MCP stdio stdout protection & PDF parser silence", () => {
  it("parseLocalDocument no emite warnings de pdfjs-dist a console.log/stdout", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "utmach-mcp-pdf-"));
    const logged = [];
    const origLog = console.log;
    console.log = (...args) => {
      logged.push(args.join(" "));
    };
    try {
      // PDF mínimo con xref desfasado a propósito para disparar "Warning: Indexing all PDF objects" en pdfjs-dist si verbosity != ERRORS
      const pdfContent = [
        "%PDF-1.4",
        "1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj",
        "2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj",
        "3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 300 144] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >> endobj",
        "4 0 obj << /Length 68 >> stream",
        "BT /F1 12 Tf 10 100 Td (Hola UTMACH IoT prueba de extraccion de texto limpio) Tj ET",
        "endstream endobj",
        "5 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj",
        "xref",
        "0 6",
        "0000000000 65535 f ",
        "0000000009 00000 n ",
        "0000000058 00000 n ",
        "0000000115 00000 n ",
        "0000000240 00000 n ",
        "0000000350 00000 n ",
        "trailer << /Size 6 /Root 1 0 R >>",
        "startxref",
        "420",
        "%%EOF",
      ].join("\n");
      const pdfPath = join(tmpDir, "test.pdf");
      writeFileSync(pdfPath, pdfContent, "utf8");

      const parsed = await parseLocalDocument(pdfPath);
      assert.equal(parsed.format, "pdf");
      assert.ok(parsed.content.includes("Hola UTMACH IoT"));
      assert.deepEqual(logged, [], `pdfjs-dist escribió en console.log: ${logged.join(" | ")}`);
    } finally {
      console.log = origLog;
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("el servidor MCP responde JSON-RPC válido por stdout con el canal protegido", async () => {
    const child = spawn(process.execPath, ["dist/mcp/server.js"], {
      stdio: ["pipe", "pipe", "pipe"],
    });

    try {
      const responseLine = await new Promise((resolvePromise, rejectPromise) => {
        let buffer = "";
        const timer = setTimeout(() => {
          rejectPromise(new Error("Timeout esperando respuesta initialize del servidor MCP"));
        }, 5000);

        child.stdout.on("data", (chunk) => {
          buffer += chunk.toString("utf8");
          const nl = buffer.indexOf("\n");
          if (nl !== -1) {
            clearTimeout(timer);
            resolvePromise(buffer.slice(0, nl));
          }
        });

        child.on("error", (err) => {
          clearTimeout(timer);
          rejectPromise(err);
        });

        const initReq = JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "initialize",
          params: {
            protocolVersion: "2024-11-05",
            capabilities: {},
            clientInfo: { name: "test-client", version: "1.0.0" },
          },
        });
        child.stdin.write(`${initReq}\n`);
      });

      const parsed = JSON.parse(responseLine);
      assert.equal(parsed.jsonrpc, "2.0");
      assert.equal(parsed.id, 1);
      assert.equal(parsed.result?.serverInfo?.name, "utmach-mcp");
    } finally {
      child.kill();
    }
  });
});
