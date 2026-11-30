#!/usr/bin/env node
import http from "node:http";
import https from "node:https";
import fs from "node:fs";
import { URL } from "node:url";

const USAGE = `Knife4j 静态文档验收

用法:
  node verify-knife4j-static.mjs --base <url> [options]

必填:
  --base <url>           应用基址，含 contextPath，如 http://127.0.0.1:8080/MonitorAppPro

可选:
  --doc-path <path>      文档目录，默认 /docs/knife4j
  --expect-paths <a,b>   规范中必须出现的 path（逗号分隔）
  --forbid-path <path>   规范中不得出现的 path（负向断言）
  --header-file <file>   认证请求头文件，每行 "Name: value"；不回显头值
  --timeout <ms>         单请求超时，默认 10000
  -h, --help             显示帮助

判据:
  doc.html 200 且含 knife4j-static-shim 标记
  doc.html 引用的首个 webjar 200
  swagger-config.json 200、可解析、urls 非空
  每个分组规范 JSON 200、可解析、paths 非空
  --expect-paths 全部命中；--forbid-path 零命中
  编造路径必须 404（负向对照）

退出码: 0 全过；1 有断言失败；2 参数/配置/请求错误。
`;

function parseArgs(argv) {
  const out = { docPath: "/docs/knife4j", timeout: 10000 };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => {
      if (i + 1 >= argv.length) throw new Error(`缺少 ${a} 的值`);
      return argv[++i];
    };
    if (a === "--base") out.base = next();
    else if (a === "--doc-path") out.docPath = next();
    else if (a === "--expect-paths") out.expectPaths = next().split(",").map((s) => s.trim()).filter(Boolean);
    else if (a === "--forbid-path") out.forbidPath = next();
    else if (a === "--header-file") out.headerFile = next();
    else if (a === "--timeout") {
      const n = Number(next());
      if (!Number.isFinite(n) || n <= 0) throw new Error("--timeout 必须是正数");
      out.timeout = n;
    } else if (a === "--help" || a === "-h") out.help = true;
    else throw new Error(`未知参数: ${a}`);
  }
  return out;
}

function loadHeaders(file) {
  if (!file) return {};
  const text = fs.readFileSync(file, "utf8");
  const headers = {};
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const i = line.indexOf(":");
    if (i <= 0) continue;
    headers[line.slice(0, i).trim()] = line.slice(i + 1).trim();
  }
  return headers;
}

function joinPath(base, p) {
  const b = base.replace(/\/+$/, "");
  const q = p.startsWith("/") ? p : `/${p}`;
  return b + q;
}

function hintForStatus(status) {
  return [301, 302, 303, 307, 308, 401, 403, 210].includes(status)
    ? "（疑似认证拦截；用 --header-file 带认证，或确认白名单，勿绕过）"
    : "";
}

function httpGet(url, headers, timeout) {
  return new Promise((resolve, reject) => {
    let u;
    try {
      u = new URL(url);
    } catch (e) {
      reject(new Error(`无效 URL: ${url}`));
      return;
    }
    const mod = u.protocol === "https:" ? https : u.protocol === "http:" ? http : null;
    if (!mod) {
      reject(new Error(`不支持的协议: ${u.protocol}`));
      return;
    }
    const req = mod.request(u, { method: "GET", headers }, (res) => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (chunk) => {
        body += chunk;
      });
      res.on("end", () => resolve({ status: res.statusCode || 0, headers: res.headers, body }));
    });
    req.on("error", (e) => reject(new Error(`请求失败 ${url}: ${e.message}`)));
    req.setTimeout(timeout, () => req.destroy(new Error(`请求超时 ${timeout}ms: ${url}`)));
    req.end();
  });
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log(USAGE);
    return;
  }
  if (!args.base) throw new Error("缺少 --base");

  const headers = loadHeaders(args.headerFile);
  const docUrl = joinPath(args.base, args.docPath);
  const docBase = `${docUrl}/`;

  let passed = 0;
  let failed = 0;
  const check = (name, ok, detail) => {
    if (ok) {
      passed++;
      console.log(`PASS ${name}`);
    } else {
      failed++;
      console.log(`FAIL ${name}${detail ? ` — ${detail}` : ""}`);
    }
  };

  const doc = await httpGet(`${docBase}doc.html`, headers, args.timeout);
  check("doc.html 200", doc.status === 200, `got ${doc.status}${hintForStatus(doc.status)}`);

  if (doc.status === 200) {
    check(
      "shim marker",
      doc.body.includes("knife4j-static-shim"),
      "未发现 knife4j-static-shim；UI 资产升级后需重新注入垫片"
    );
    const assetMatch = doc.body.match(/(?:src|href)=["']?([^"'\s>]*webjars\/[^"'\s>]+\.(?:js|css))/i);
    if (assetMatch) {
      const assetUrl = new URL(assetMatch[1], docBase).toString();
      const asset = await httpGet(assetUrl, headers, args.timeout);
      check(`asset ${assetMatch[1]} 200`, asset.status === 200, `got ${asset.status}${hintForStatus(asset.status)}`);
    } else {
      check("asset reference", false, "doc.html 未引用 webjars 资产");
    }
  }

  const configUrl = `${docBase}v3/api-docs/swagger-config.json`;
  const config = await httpGet(configUrl, headers, args.timeout);
  check("swagger-config.json 200", config.status === 200, `got ${config.status}${hintForStatus(config.status)}`);

  let groups = [];
  if (config.status === 200) {
    try {
      const j = JSON.parse(config.body);
      groups = Array.isArray(j.urls) ? j.urls : [];
      check("swagger-config urls", groups.length > 0, `urls=${groups.length}`);
    } catch (e) {
      check("swagger-config JSON", false, e.message);
    }
  }

  const extConfig = await httpGet(`${docBase}v3/api-docs/swagger-config`, headers, args.timeout);
  if (extConfig.status === 404) {
    console.log("INFO 无扩展名 swagger-config 404（JFinal 预期；垫片应把它改写为 .json）");
  } else if (extConfig.status === 200) {
    console.log("INFO 无扩展名 swagger-config 200（该服务器可直接服务，垫片非必需）");
  } else {
    console.log(`INFO 无扩展名 swagger-config 状态 ${extConfig.status}${hintForStatus(extConfig.status)}`);
  }

  const allPaths = new Set();
  for (const g of groups) {
    if (!g || typeof g.url !== "string") {
      check("group url", false, "urls[] 缺少 url");
      continue;
    }
    let specUrl;
    try {
      specUrl = new URL(g.url, docBase).toString();
    } catch (e) {
      check(`group url ${g.url}`, false, e.message);
      continue;
    }
    const spec = await httpGet(specUrl, headers, args.timeout);
    check(`spec ${g.name || g.url} 200`, spec.status === 200, `got ${spec.status}${hintForStatus(spec.status)}`);
    if (spec.status === 200) {
      try {
        const j = JSON.parse(spec.body);
        const keys = Object.keys(j.paths || {});
        keys.forEach((k) => allPaths.add(k));
        check(`spec paths ${g.name || g.url}`, keys.length > 0, `paths=${keys.length}`);
      } catch (e) {
        check(`spec JSON ${g.name || g.url}`, false, e.message);
      }
    }
  }

  if (args.expectPaths && args.expectPaths.length) {
    const actual = [...allPaths].join(", ") || "(空)";
    for (const p of args.expectPaths) check(`expect path ${p}`, allPaths.has(p), `实际 paths=${actual}`);
  }
  if (args.forbidPath) {
    check(`forbid path ${args.forbidPath}`, !allPaths.has(args.forbidPath), "该 path 不应出现");
  }

  const missingUrl = `${docBase}__missing__-${Date.now()}.html`;
  const missing = await httpGet(missingUrl, headers, args.timeout);
  check(
    "negative control 404",
    missing.status === 404,
    `got ${missing.status}${hintForStatus(missing.status)}；若为 200，说明未知路径被品牌页/SPA fallback 接管，404 判据不可信`
  );

  console.log(`SUMMARY ${passed} passed, ${failed} failed, ${passed + failed} checks`);
  if (failed > 0) process.exitCode = 1;
}

main().catch((e) => {
  console.error(`FAIL ${e.message}`);
  process.exitCode = 2;
});
