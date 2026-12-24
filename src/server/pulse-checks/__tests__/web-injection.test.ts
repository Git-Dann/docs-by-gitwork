import { describe, expect, it } from "vitest";
import { evaluateWebSourceChecks, MAYBE_DANGEROUS } from "../web-repo-source";
import { templateLiterals } from "../web-injection";

const checks = (path: string, text: string) => evaluateWebSourceChecks({ owner: "acme", repo: "shop", paths: [path, "src/main.ts"], files: new Map([[path, text], ["src/main.ts", "start();"]]), truncated: false, accessible: true });
const status = (key: string, path: string, text: string) => checks(path, text).find((c) => c.checkKey === key)?.status;
const SQL = "web_sql_string_building", REDIRECT = "pulse_open_redirect", SSRF = "pulse_ssrf", HTML = "web_raw_html_injection", JWT = "web_jwt_verification";

describe("web_sql_string_building: what lands in the gap", () => {
  it.each([
    ["placeholders in the gap", "db.all(`SELECT * FROM orders WHERE id IN (${ids.map(() => '?').join(',')})`, ids)"],
    ["placeholders by index", "pool.query(`SELECT * FROM orders WHERE id IN (${ids.map((_, i) => `$${i + 1}`).join(', ')})`, ids)"],
    ["placeholders named first", "const placeholders = ids.map(() => '?').join(', ');\ndb.all(`SELECT * FROM orders WHERE id IN (${placeholders})`, ids)"],
    ["placeholders under another name", "const marks = new Array(ids.length).fill('?').join(',');\ndb.all(`SELECT * FROM orders WHERE id IN (${marks})`, ids)"],
    ["rows of placeholders", "const rows = items.map((_, i) => `($${i * 2 + 1}, $${i * 2 + 2})`).join(',');\npool.query(`INSERT INTO lines (a, b) VALUES (1, 1), ${rows}`, vals)"],
    ["a constant table", "const TABLE = 'orders';\ndb.all(`SELECT * FROM ${TABLE} WHERE id = ?`, [id])"],
    ["a constant in an object", "db.all(`SELECT * FROM ${TABLES.orders} WHERE id = ?`, [id])"],
    ["a name picked from a list here", "const SORTS = { newest: 'created_at', price: 'price' };\nconst col = SORTS[req.query.sort] ?? 'created_at';\ndb.all(`SELECT * FROM orders WHERE shop = ? AND (${col} IS NOT NULL)`, [s])"],
    ["a table named in a loop over a literal", "for (const table of ['orders', 'lines']) {\n  await db.query(`DELETE FROM ${table}`);\n}"],
    ["a table name checked against a list", "if (!ALLOWED.includes(name)) throw new Error('no');\ndb.all(`SELECT * FROM ${name} WHERE id = ?`, [id])"],
    ["a variable made a number", "const id = Number(req.params.id);\ndb.all(`SELECT * FROM orders WHERE id = ${id}`)"],
    ["a number", "db.all(`SELECT * FROM orders WHERE id = ${Number(req.params.id)}`)"],
    ["an escaped value", "conn.query(`SELECT * FROM orders WHERE email = ${mysql.escape(email)}`)"],
    ["Prisma.sql", "prisma.$queryRaw(Prisma.sql`SELECT * FROM orders WHERE id = ${id}`)"],
    ["Prisma.join", "await prisma.$queryRaw`SELECT * FROM orders WHERE id IN (${Prisma.join(ids)})`"],
    ["a typed tag", "await prisma.$queryRaw<Order[]>`SELECT * FROM orders WHERE id = ${id}`"],
    ["the drizzle and kysely tag", "await sql`SELECT * FROM ${orders} WHERE id = ${id}`.execute(db)"],
    ["a list escaped one by one", "const list = ids.map((id) => `'${escapeSql(id)}'`).join(', ');\ndb.all(`SELECT * FROM orders WHERE id IN (${list})`)"],
    ["a fragment the code built", "db.all(`SELECT ${getDateSql('at')} FROM orders WHERE shop_id = ${shopIdSql}`)"],
    ["a column list", "db.all(`INSERT INTO orders (${columns.join(', ')}) SELECT 1`)"],
    ["a typed tag over several lines", "await prisma.$queryRaw<\n  { id: string; at: Date | null }[]\n>`SELECT * FROM orders WHERE id = ${id}`"],
    ["a sentence with a value in it", "log(`Now delete from ${place} and update the set`)"],
    ["a label, not a query", "toast(`Select a file from ${folder}`)"],
  ])("leaves alone %s", (_, code) => expect(status(SQL, "src/db.ts", code)).toBeUndefined());

  it.each([
    ["a value", "db.all(`SELECT * FROM users WHERE id = ${id}`)"],
    ["a request value", "db.all(`SELECT * FROM users WHERE email = '${req.query.email}'`)"],
    ["values joined without placeholders", "db.all(`SELECT * FROM users WHERE id IN (${ids.join(',')})`)"],
    ["values quoted by hand", "db.all(`SELECT * FROM users WHERE name IN (${names.map((n) => `'${n}'`).join(',')})`)"],
    ["a variable given a request value", "const email = req.body.email;\ndb.all(`SELECT * FROM users WHERE email = '${email}'`)"],
    ["a table from the request", "const table = req.query.table;\ndb.all(`SELECT * FROM ${table} WHERE id = 1`)"],
    ["the second gap", "db.all(`SELECT * FROM ${TABLE} WHERE id = ${id}`)"],
    ["a search box", "db.all(`SELECT * FROM orders WHERE name LIKE '%${searchQuery}%'`)"],
    ["lower-case SQL", "db.all(`select * from users where id = ${id}`)"],
    ["$queryRawUnsafe", "prisma.$queryRawUnsafe(`SELECT * FROM users WHERE id = ${id}`)"],
    ["Prisma.raw of the request", "await prisma.$queryRaw`SELECT * FROM users WHERE id = ${Prisma.raw(req.query.id)}`"],
    ["returned from a function", "function q(id) { return `SELECT * FROM users WHERE id = ${id}`; }"],
    ["joined with +", "db.query(\"SELECT * FROM users WHERE email = '\" + req.body.email + \"'\")"],
  ])("flags %s", (_, code) => expect(status(SQL, "src/db.ts", code)).toBe("FAIL"));

  it("Python: placeholders and constants are fine, values are not", () => {
    expect(status(SQL, "app/db.py", "marks = ', '.join(['%s'] * len(ids))\ncur.execute(f\"SELECT * FROM orders WHERE id IN ({marks})\", ids)")).toBeUndefined();
    expect(status(SQL, "app/db.py", "cur.execute(\"SELECT * FROM orders WHERE id IN ({})\".format(','.join('?' for _ in ids)), ids)")).toBeUndefined();
    expect(status(SQL, "app/db.py", "cur.execute(\"SELECT * FROM users WHERE id = %s\", (uid,))")).toBeUndefined();
    expect(status(SQL, "app/db.py", "cur.execute(f\"SELECT * FROM users WHERE id = {uid}\")")).toBe("FAIL");
    expect(status(SQL, "app/db.py", "cur.execute(\"SELECT * FROM users WHERE name = '{}'\".format(name))")).toBe("FAIL");
    expect(status(SQL, "app/db.py", "cur.execute(\"SELECT * FROM users WHERE name = '%s'\" % name)")).toBe("FAIL");
  });

  it.each([
    ["$_GET joined", "<?php $r = mysqli_query($db, \"SELECT * FROM users WHERE id = \" . $_GET['id']);"],
    ["$_GET inside", "<?php $r = $pdo->query(\"SELECT * FROM users WHERE id = {$_GET['id']}\");"],
    ["$_POST in quotes", "<?php $sql = \"SELECT * FROM users WHERE email = '\" . $_POST['email'] . \"'\";"],
    ["DB::select", "<?php $id = $request->input('id');\nreturn DB::select(\"SELECT * FROM users WHERE id = $id\");"],
    ["whereRaw", "<?php User::whereRaw(\"email = '$email'\")->first();"],
    ["whereRaw joined", "<?php User::whereRaw('email = ' . $email)->first();"],
  ])("PHP: flags %s", (_, code) => expect(status(SQL, "app/Users.php", code)).toBe("FAIL"));

  it.each([
    ["bound values", "<?php DB::select('SELECT * FROM users WHERE id = ?', [$_GET['id']]);"],
    ["a cast", "<?php $id = (int) $_GET['id'];\nDB::select(\"SELECT * FROM users WHERE id = $id\");"],
    ["whereRaw with bindings", "<?php User::whereRaw('lower(email) = ?', [$email])->first();"],
    ["placeholders", "<?php $marks = implode(',', array_fill(0, count($ids), '?'));\nDB::select(\"SELECT * FROM users WHERE id IN ($marks)\", $ids);"],
    ["the WordPress table prefix", "<?php $wpdb->query(\"DELETE FROM {$wpdb->prefix}orders WHERE done = 1\");"],
    ["a message", "<?php echo \"Showing results for \" . $_GET['q'];"],
  ])("PHP: leaves alone %s", (_, code) => expect(status(SQL, "app/Users.php", code)).toBeUndefined());

  it("Ruby: params in a string is flagged; bound, cast and quoted are not", () => {
    expect(status(SQL, "app/models/user.rb", "User.where(\"email = '#{params[:email]}'\")")).toBe("FAIL");
    expect(status(SQL, "app/models/user.rb", "User.where(\"name LIKE '%#{term}%'\")")).toBe("FAIL");
    expect(status(SQL, "app/models/user.rb", "User.order(\"#{params[:sort]} desc\")")).toBe("FAIL");
    for (const ok of ["User.where('email = ?', params[:email])", "User.where(email: params[:email])", "User.where(\"id = #{params[:id].to_i}\")", "User.where(\"name = #{connection.quote(name)}\")", "User.where(\"#{table_name}.done = true\")", "puts \"Hello #{params[:name]}\""]) {
      expect(status(SQL, "app/models/user.rb", ok), ok).toBeUndefined();
    }
  });
});

describe("pulse_open_redirect", () => {
  const S = (code: string) => status(REDIRECT, "src/app/api/go/route.ts", code);
  it.each([
    "return NextResponse.redirect(req.nextUrl.searchParams.get('next')!)",
    "return NextResponse.redirect(new URL(request.nextUrl.searchParams.get('next') ?? '/', request.url))",
    "export async function GET(request) {\n  const next = request.nextUrl.searchParams.get('next');\n  return NextResponse.redirect(next!);\n}",
    "export async function GET(request) {\n  const { searchParams } = new URL(request.url);\n  const to = searchParams.get('to');\n  if (!to) return new Response('no', { status: 400 });\n  return Response.redirect(to);\n}",
    "app.get('/go', (req, res) => {\n  const { url } = req.query;\n  res.redirect(302, url);\n});",
    "app.get('/go', (req, res) => {\n  const url = req.query.url || '/';\n  console.log(url);\n  res.redirect(url);\n});",
  ])("flags %#", (c) => expect(S(c)).toBe("FAIL"));
  it("flags Python and PHP", () => {
    expect(status(REDIRECT, "app/views.py", "def go(request):\n    target = request.GET.get('next')\n    return redirect(target)\n")).toBe("FAIL");
    expect(status(REDIRECT, "go.php", "<?php\n$to = $_GET['to'];\nheader('Location: ' . $to);\n")).toBe("FAIL");
  });
  it.each([
    "return NextResponse.redirect(new URL('/login', req.nextUrl))",
    "return NextResponse.redirect(req.nextUrl.clone())",
    "const next = req.nextUrl.searchParams.get('next');\nif (!next?.startsWith('/')) return bad();\nreturn NextResponse.redirect(new URL(next, req.url));",
    "const next = req.query.next;\nif (!ALLOWED.includes(next)) return res.sendStatus(400);\nres.redirect(next);",
    "const next = safeNext(req.query.next);\nres.redirect(next);",
    "const next = req.query.next;\nconst target = sameOrigin(next) ? next : '/';\nres.redirect(target);",
    "const next = req.query.next;\nif (new URL(next).origin !== ORIGIN) throw new Error('no');\nres.redirect(next);",
    "app.get('/a', (req, res) => {\n  const id = req.params.id;\n  res.redirect(`/orders/${id}`);\n});",
    "function a(req) {\n  const next = req.query.next;\n  return next;\n}\nfunction b(next, res) {\n  res.redirect(next);\n}",
  ])("leaves alone %#", (c) => expect(S(c)).toBeUndefined());
  it("leaves alone Django's own check", () => {
    expect(status(REDIRECT, "app/views.py", "def go(request):\n    target = request.GET.get('next')\n    if not url_has_allowed_host_and_scheme(target, allowed_hosts=None):\n        target = '/'\n    return redirect(target)\n")).toBeUndefined();
  });
});

describe("pulse_ssrf", () => {
  const S = (code: string) => status(SSRF, "src/app/api/proxy/route.ts", code);
  it.each([
    "const r = await fetch(req.nextUrl.searchParams.get('url')!)",
    "export async function POST(req) {\n  const { url } = await req.json();\n  const r = await fetch(url);\n}",
    "export async function POST(req) {\n  const body = await req.json();\n  const r = await fetch(body.url, { method: 'GET' });\n}",
    "const target = req.query.target;\nconst r = await axios.get(target);",
  ])("flags %#", (c) => expect(S(c)).toBe("FAIL"));
  it.each([
    "const { url } = await req.json();\nawait assertPublicUrl(url);\nconst r = await fetch(url);",
    "const { url } = await req.json();\nconst parsed = schema.parse({ url });\nconst r = await fetch(parsed.url);",
    "const id = req.query.id;\nconst r = await fetch(`https://api.example.com/items/${id}`);",
    "const id = req.params.id;\nconst item = await repo.fetch(id);",
    "const r = await fetch(request.url);",
    "const body = await req.json();\nconst r = await fetch('https://api.example.com', { body: JSON.stringify(body) });",
  ])("leaves alone %#", (c) => expect(S(c)).toBeUndefined());
  it("Python requests", () => {
    expect(status(SSRF, "app/views.py", "def proxy():\n    url = request.args.get('url')\n    return requests.get(url).text\n")).toBe("FAIL");
    expect(status(SSRF, "app/views.py", "def proxy():\n    url = request.args.get('url')\n    if urlparse(url).hostname not in HOSTS:\n        abort(400)\n    return requests.get(url).text\n")).toBeUndefined();
  });
});

describe("web_raw_html_injection reads v-html", () => {
  const S = (t: string) => status(HTML, "src/components/Note.vue", t);
  it("flags a value, not a constant or a sanitised one", () => {
    expect(S("<template><div v-html=\"note.body\" /></template>")).toBe("FAIL");
    expect(S("<template><div v-html=\"render(note)\" /></template>\n<script setup>\nfunction render(n) { return marked(n.body) }\n</script>")).toBe("FAIL");
    expect(S("<template><div v-html=\"DOMPurify.sanitize(note.body)\" /></template>")).toBe("PASS");
    expect(S("<template><div v-html=\"clean\" /></template>\n<script setup>\nconst clean = computed(() => DOMPurify.sanitize(props.body))\n</script>")).toBe("PASS");
    expect(S("<template><div v-html=\"icon\" /></template>\n<script setup>\nconst icon = '<svg></svg>'\n</script>")).toBe("PASS");
    expect(S("<template><!-- <div v-html=\"note.body\" /> --><p>{{ note.body }}</p></template>")).toBeUndefined();
  });
});

describe("web_jwt_verification: a token read but not checked", () => {
  const S = (t: string) => status(JWT, "src/auth.ts", t);
  it("warns when it decides who someone is", () => {
    expect(S("const token = req.headers.authorization.split(' ')[1];\nconst payload = jwt.decode(token);\nconst user = await db.user.findUnique({ where: { id: payload.sub } });")).toBe("WARN");
    expect(S("const claims = jwtDecode(cookies().get('session').value);\nif (claims.role === 'admin') return next();")).toBe("WARN");
    expect(S("req.user = jwt.decode(req.cookies.session);")).toBe("WARN");
  });
  it("leaves alone a key id, an expiry, a verified token and the browser", () => {
    expect(S("const h = req.headers.authorization;\nconst d = jwt.decode(h, { complete: true });\nconst key = await keys(d.header.kid);")).toBeUndefined();
    expect(S("const t = req.cookies.t;\nconst d = jwt.decode(t);\nif (d.exp * 1000 < Date.now()) refresh();")).toBeUndefined();
    expect(S("const t = req.cookies.t;\njwt.verify(t, SECRET);\nconst d = jwt.decode(t);\nconst id = d.sub;")).toBeUndefined();
    expect(S("const t = localStorage.getItem('t');\nconst d = jwtDecode(t);\nsetName(d.email); // request")).toBeUndefined();
  });
});

describe("the readers", () => {
  it("knows a tag from a keyword", () => {
    const tags = templateLiterals("sql`a ${b}`; return `c ${d}`; q<Row[]>`e`; x = `f ${`g ${h}`} i`; // `no`\n'`' + `j`").map((t) => t.tag);
    expect(tags).toEqual(["sql", null, "q", null, null]);
  });
  it("the quick look lets through every file the redirect and request rules can flag", () => {
    for (const t of ["const next = req.query.next;\nres.redirect(next)", "const { url } = await req.json();\nfetch(url)", "$to = $_GET['to'];\nheader('Location: ' . $to)", "const d = jwtDecode(t)"]) expect(MAYBE_DANGEROUS.test(t), t).toBe(true);
    expect(MAYBE_DANGEROUS.test("export const add = (a, b) => a + b;")).toBe(false);
  });
  it("stays fast on hostile input", () => {
    const started = performance.now();
    for (const unit of ["`", "${", "`${", "SELECT ", "\"SELECT * FROM a WHERE b = ", "'", "const a = req.query.", "{", "const x = jwt.decode(", " v-html=\"", "<!--", " ", "x = y;\n", "DB::select(\"SELECT $a "]) {
      const t = `req.query searchParams $_GET jwt.decode( ${unit.repeat(Math.floor(60_000 / unit.length))}`;
      for (const p of ["a.ts", "a.php", "a.rb", "a.vue"]) checks(p, t);
    }
    expect(performance.now() - started).toBeLessThan(20_000);
  }, 60_000);
});
