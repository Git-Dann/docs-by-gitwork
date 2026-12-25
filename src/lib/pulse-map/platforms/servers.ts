/** FastAPI, Flask, Rails, Spring and Go: what they need, how to start and test them, and their data where the code says. */
import { personalKinds } from "../personal";
import type { MapModel } from "@/types/pulse-map";
import { at, baseOf, dirOf, join, nearest, nothing, ownCode, Settings, sh, under, uniq, versionIn, type PlatformFound, type PlatformInput } from "./common";
import { readGradle } from "./android";

// ── Python ────────────────────────────────────────────────────────────────────

/** SQLAlchemy and SQLModel classes that are tables. */
function pythonModels(input: PlatformInput): MapModel[] {
  type Class = { name: string; file: string; bases: string[]; fields: string[]; table: string; isTable: boolean; to: string[] };
  const classes = new Map<string, Class>();
  for (const [file, text] of input.files) {
    if (!file.endsWith(".py") || !ownCode(file) || /(?:^|\/)(?:alembic|migrations)\//.test(file) || !/\b(?:sqlalchemy|sqlmodel|SQLAlchemy|DeclarativeBase)\b|\bdb\.Model\b/.test(text)) continue;
    let open: Class | null = null;
    for (const raw of text.split("\n")) {
      const line = raw.slice(0, 400);
      const cls = /^class (\w{1,80})\(([^)\n]{0,200})\) {0,4}:/.exec(line);
      if (cls) {
        open = { name: cls[1], file, bases: cls[2].split(",").map((b) => b.trim()), fields: [], table: cls[1].toLowerCase(), isTable: /\btable {0,4}= {0,4}True\b/.test(cls[2]), to: [] };
        if (!classes.has(open.name)) classes.set(open.name, open);
        continue;
      }
      if (!open) continue;
      if (/^\S/.test(line)) { if (!/^[)#\]]/.test(line)) open = null; continue; }
      const table = /^\s{1,8}__tablename__ {0,4}(?:: {0,4}\w{1,20} {0,4})?= {0,4}["'](\w{1,80})["']/.exec(line)?.[1];
      if (table) { open.table = table; open.isTable = true; continue; }
      const field = /^ {2,8}(\w{1,80}) {0,4}(?::([^=\n]{1,160}))?(?:=(.{0,300}))?$/.exec(line);
      if (!field) continue;
      const [, name, type = "", value = ""] = field;
      if (/\b(?:relationship|Relationship)\(/.test(value)) { open.to.push(...[...`${type} ${value}`.matchAll(/["'\[]([A-Z]\w{1,80})["'\]]/g)].map((m) => m[1])); continue; }
      const key = /\b(?:ForeignKey\(|foreign_key {0,2}= {0,2})\s{0,4}["'](\w{1,80})\./.exec(value)?.[1];
      if (key) open.to.push(key);
      if (/\b(?:Column|mapped_column|Field)\(/.test(value)) { open.isTable ||= /\bColumn\(|\bmapped_column\(/.test(value); open.fields.push(name); }
      else if (type.trim() && !name.startsWith("_") && !name.startsWith("model_")) open.fields.push(name);
    }
  }
  // SQLModel keeps the shared columns on a class that is not a table itself, so they are looked up.
  const fieldsOf = (c: Class, depth = 0): string[] => uniq([...c.fields, ...(depth < 5 ? c.bases.flatMap((b) => { const base = classes.get(b); return base && base !== c ? fieldsOf(base, depth + 1) : []; }) : [])]);
  const tables = [...classes.values()].filter((c) => c.isTable && c.fields.length > 0 && !/^(?:Base|\w{1,40}Mixin)$/.test(c.name));
  const known = new Map(tables.flatMap((c) => [[c.name, c.name], [c.table, c.name]] as [string, string][]));
  return tables.slice(0, 200).map((c) => { const f = fieldsOf(c); return { name: c.name, fields: f.length, links: uniq(c.to.map((t) => known.get(t)).filter((n): n is string => Boolean(n) && n !== c.name)), file: c.file, personal: personalKinds(f) }; });
}

export function readPythonServer(input: PlatformInput): PlatformFound | null {
  // `app = FastAPI(` names both the file and the thing in it, which is all a start command needs.
  const starts = [...input.files].flatMap(([p, t]) => {
    if (!p.endsWith(".py") || !ownCode(p)) return [];
    const m = /^(\w{1,40})(?: {0,4}: {0,4}\w{1,40})? {0,4}= {0,4}(?:fastapi\.|flask\.)?(FastAPI|Flask)\(/m.exec(t);
    return m ? [{ path: p, name: m[1], kit: m[2] }] : [];
  });
  const path = nearest(starts.map((s) => s.path));
  const main = starts.find((s) => s.path === path);
  if (!main) return null;
  const out = nothing();
  const lists = input.paths.filter((p) => /(?:^|\/)(?:pyproject\.toml|requirements\.txt)$/.test(p) && ownCode(p) && under(main.path, dirOf(p)));
  // The closest one above it: a workspace has another at the top.
  const list = lists.sort((a, b) => b.split("/").length - a.split("/").length || (a.endsWith(".txt") ? -1 : 1))[0];
  const dir = list ? dirOf(list) : "";
  const text = lists.map((l) => input.files.get(l) ?? "").join("\n");
  const has = (p: string) => input.paths.includes(join(dir, p)) || input.paths.includes(p);
  const uv = has("uv.lock");
  const poetry = !uv && has("poetry.lock");
  const go = uv ? "uv run " : poetry ? "poetry run " : "";
  const version = /^requires-python {0,4}= {0,4}["']([^"'\n]{1,30})["']/m.exec(text)?.[1] ?? (/^python {0,4}= {0,4}["']([^"'\n]{1,30})["']/m.exec(text)?.[1]) ?? input.files.get(join(dir, ".python-version"))?.trim();
  out.needs.push(version && /^[\w.<>=~^, *-]{1,30}$/.test(version) ? `Python ${version}` : "Python");
  if (uv) out.needs.push("uv");
  if (poetry) out.needs.push("Poetry");
  if (list) out.install.push({ command: at(dir, uv ? "uv sync" : poetry ? "poetry install" : list.endsWith(".txt") ? "pip install -r requirements.txt" : "pip install -e ."), what: "Installs the Python libraries" });
  if (has("alembic.ini")) out.setup.push({ command: at(dir, `${go}alembic upgrade head`), what: "Updates the database's shape" });
  const file = (dir ? main.path.slice(dir.length + 1) : main.path).replace(/\.py$/, "");
  const dotted = file.replace(/\/__init__$/, "").replace(/\//g, ".");
  if (/^[\w.]+$/.test(dotted)) {
    if (main.kit === "Flask") out.run.push({ command: at(dir, `${go}flask --app ${dotted} run --debug`), what: "Runs it on your machine" });
    else if (/\buvicorn\b|\bfastapi\[(?:standard|all)\]/.test(text)) out.run.push({ command: at(dir, `${go}uvicorn ${dotted}:${main.name} --reload`), what: "Runs it on your machine. Its own API pages are at /docs" });
    else out.run.push({ command: at(dir, `${go}uvicorn ${dotted}:${main.name} --reload`), what: "Runs it on your machine. Install uvicorn first: the project does not list it" });
  }
  out.start.push({ path: main.path, why: "Where the server starts" });
  out.models = pythonModels(input);
  out.tests = input.paths.some((p) => under(p, dir) && /(?:^|\/)(?:test_[\w-]{1,80}|[\w-]{1,80}_test)\.py$/.test(p));
  if (out.tests) out.other.push({ command: at(dir, `${go}pytest`), what: "Runs the tests" });
  return out;
}

// ── Rails ─────────────────────────────────────────────────────────────────────

export function readRails(input: PlatformInput): PlatformFound | null {
  const config = nearest(input.paths.filter((p) => /(?:^|\/)config\/application\.rb$/.test(p) && ownCode(p)));
  if (config === undefined) return null;
  const dir = dirOf(dirOf(config));
  const gemfile = input.files.get(join(dir, "Gemfile"));
  if (!gemfile || !/\bgem\s{1,9}["']rails["']/.test(gemfile)) return null;
  const out = nothing();
  const has = (p: string) => input.paths.includes(join(dir, p));
  const ruby = input.files.get(join(dir, ".ruby-version"))?.trim().replace(/^ruby-/, "") ?? /^ruby {1,9}["']([^"'\n]{1,30})["']/m.exec(gemfile)?.[1];
  out.needs.push(ruby && /^[\w.~> -]{1,30}$/.test(ruby) ? `Ruby ${ruby}` : "Ruby");
  out.install.push({ command: at(dir, "bundle install"), what: "Installs the Ruby libraries" });
  out.setup.push({ command: at(dir, "bin/rails db:prepare"), what: "Makes the database and brings it up to date" });
  out.run.push(has("bin/dev") ? { command: at(dir, "bin/dev"), what: "Runs it on your machine, with everything it needs beside it" } : { command: at(dir, "bin/rails server"), what: "Runs it on your machine" });
  const rspec = /\brspec/.test(gemfile) && input.paths.some((p) => p.startsWith(join(dir, "spec/")));
  const minitest = input.paths.some((p) => p.startsWith(join(dir, "test/")) && p.endsWith("_test.rb"));
  out.tests = rspec || minitest;
  if (out.tests) out.other.push({ command: at(dir, rspec ? "bundle exec rspec" : "bin/rails test"), what: "Runs the tests" });
  if (has("config/routes.rb")) out.start.push({ path: join(dir, "config/routes.rb"), why: "The addresses it answers" });
  const schemaPath = join(dir, "db/schema.rb");
  const schema = input.files.get(schemaPath);
  if (schema) {
    const joins = [...schema.matchAll(/^ {0,8}add_foreign_key "(\w{1,80})", "(\w{1,80})"/gm)].map((m) => [m[1], m[2]]);
    for (const part of schema.split(/^ {0,8}create_table "/m).slice(1, 400)) {
      const name = /^(\w{1,80})"/.exec(part)?.[1];
      if (!name) continue;
      const columns = [...part.split(/^ {0,8}end$/m)[0].matchAll(/^ {0,12}t\.(\w{1,30}) "(\w{1,80})"/gm)].filter((c) => c[1] !== "index").map((c) => c[2]);
      out.models.push({ name, fields: columns.length, links: uniq(joins.filter((j) => j[0] === name && j[1] !== name).map((j) => j[1])), file: schemaPath, personal: personalKinds(columns) });
    }
  }
  out.unread = "a Rails project's addresses";
  return out;
}

// ── Spring ────────────────────────────────────────────────────────────────────

export function readSpring(input: PlatformInput): PlatformFound | null {
  const gradle = readGradle(input);
  const plugin = gradle.libraries.get("org.springframework.boot");
  const pom = nearest([...input.files].filter(([p, t]) => /(?:^|\/)pom\.xml$/.test(p) && ownCode(p) && t.includes("org.springframework.boot")).map(([p]) => p));
  const build = plugin?.from;
  if (build === undefined && pom === undefined) return null;
  const out = nothing();
  const text = input.files.get(pom ?? build!) ?? "";
  const maven = pom !== undefined;
  const version = maven ? versionIn(/<artifactId>spring-boot-starter-parent<\/artifactId>\s{0,40}<version>([^<]{1,40})/.exec(text)?.[1]) : plugin!.version;
  out.stack.push({ name: "Spring Boot", version, what: "Server" });
  const java = maven ? /<java\.version>(\d{1,2})</.exec(text)?.[1] : /\bJavaLanguageVersion\.of\((\d{1,2})\)/.exec(text)?.[1];
  const kotlin = input.paths.some((p) => /\/src\/main\/kotlin\//.test(`/${p}`) && p.endsWith(".kt"));
  out.stack.push({ name: kotlin ? "Kotlin" : "Java", version: kotlin ? null : java ?? null, what: "Language" });
  out.needs.push(java ? `Java ${java}` : "Java");
  const dir = dirOf(pom ?? build!);
  const wrapper = nearest(input.paths.filter((p) => baseOf(p) === (maven ? "mvnw" : "gradlew") && under(dir ? `${dir}/x` : "x", dirOf(p))));
  const root = wrapper !== undefined ? dirOf(wrapper) : dir;
  const tool = wrapper !== undefined ? (maven ? "./mvnw" : "./gradlew") : maven ? "mvn" : "gradle";
  out.run.push({ command: at(root, `${tool} ${maven ? "spring-boot:run" : "bootRun"}`), what: "Runs it on your machine" });
  out.tests = input.paths.some((p) => under(p, dir) && /(?:^|\/)src\/test\/.{1,300}\.(?:java|kt)$/.test(p));
  if (out.tests) out.other.push({ command: at(root, `${tool} test`), what: "Runs the tests" });
  const main = [...input.files].find(([p, t]) => /\.(?:java|kt)$/.test(p) && ownCode(p) && under(p, dir) && /^@SpringBootApplication\b/m.test(t));
  if (main) out.start.push({ path: main[0], why: "Where the server starts" });
  const settings = new Settings();
  for (const [path, t] of input.files) {
    if (!/(?:^|\/)application[\w-]{0,30}\.(?:ya?ml|properties)$/.test(path) || !ownCode(path)) continue;
    out.start.push(...(out.start.some((s) => s.path.includes("application.")) || !/(?:^|\/)application\.\w+$/.test(path) ? [] : [{ path, why: "Its settings" }]));
    // `${PORT:8080}` has a value already, so nobody has to be asked for it.
    for (const m of t.matchAll(/\$\{([A-Z][A-Z0-9_]{2,80})(?::}|})/g)) settings.add(m[1], "an environment variable", path);
  }
  out.settings = settings.list();
  out.unread = "a Spring project's addresses or data";
  return out;
}

// ── Go ────────────────────────────────────────────────────────────────────────

export function readGo(input: PlatformInput): PlatformFound | null {
  const mod = nearest(input.paths.filter((p) => /(?:^|\/)go\.mod$/.test(p) && ownCode(p)));
  if (mod === undefined) return null;
  const dir = dirOf(mod);
  const text = input.files.get(mod) ?? "";
  const out = nothing();
  const version = /^go (\d[\d.]{0,10})/m.exec(text)?.[1] ?? null;
  out.stack.push({ name: "Go", version, what: "Language" });
  for (const m of text.matchAll(/^(?:require )?[ \t]{0,8}([\w./-]{3,200}) v(\d[\w.+-]{0,60})([^\n]{0,60})/gm)) {
    if (m[3].includes("// indirect")) continue;
    out.libraries.push({ name: m[1], from: mod });
    const s = GO_LIBRARIES.find(([re]) => re.test(m[1]));
    if (s && !out.stack.some((x) => x.name === s[1])) out.stack.push({ name: s[1], version: versionIn(m[2]), what: s[2] });
  }
  out.needs.push(version ? `Go ${version}` : "Go");
  out.install.push({ command: at(dir, "go mod download"), what: "Installs the libraries" });
  const mains = input.paths.filter((p) => under(p, dir) && ownCode(p) && /^(?:cmd\/[\w-]{1,60}\/)?main\.go$/.test(dir ? p.slice(dir.length + 1) : p));
  // A library somebody else imports: there is nothing here to run.
  if (mains.length === 0 && dir) return null;
  const top = mains.find((p) => dirOf(p) === dir);
  const first = top ?? mains.find((p) => /\/(?:server|api|web|app|serve)\/main\.go$/.test(p)) ?? (mains.length === 1 ? mains[0] : undefined);
  const go = (p: string) => at(dir, `go run ${dirOf(p) === dir ? "." : sh(`./${dir ? dirOf(p).slice(dir.length + 1) : dirOf(p)}`)}`);
  if (first) { out.run.push({ command: go(first), what: "Runs it on your machine" }); out.start.push({ path: first, why: "Where it starts" }); }
  for (const p of mains) if (p !== first) out.other.push({ command: go(p), what: `Runs ${baseOf(dirOf(p)) || "it"}` });
  out.tests = input.paths.some((p) => under(p, dir) && p.endsWith("_test.go"));
  if (out.tests) out.other.push({ command: at(dir, "go test ./..."), what: "Runs the tests" });
  out.unread = "a Go project's addresses or data";
  return out;
}

const GO_LIBRARIES: [RegExp, string, string][] = [
  [/^github\.com\/gin-gonic\/gin$/, "Gin", "Server"], [/^github\.com\/labstack\/echo/, "Echo", "Server"], [/^github\.com\/gofiber\/fiber/, "Fiber", "Server"], [/^github\.com\/go-chi\/chi/, "Chi", "Server"],
  [/^gorm\.io\/gorm$/, "GORM", "Database access"], [/^entgo\.io\/ent$/, "Ent", "Database access"], [/^github\.com\/spf13\/cobra$/, "Cobra", "Command line"],
];
