// @vitest-environment node
/**
 * December 2026: repository rules that accused correct code. Each pair is the healthy code
 * that used to be flagged, and the fault that still has to be.
 */
import { describe, expect, it } from "vitest";
import { evaluateServiceDepthChecks } from "../service-depth";
import { evaluateOperationalDepthChecks } from "../operational-depth";
import { evaluateBackendServiceChecks } from "../backend-service";
import { productionOutcomes } from "../../pulse-agents/deploy-agent";
import type { RepoSnapshot } from "../native-mobile";

const snap = (files: Record<string, string>): RepoSnapshot =>
  ({ accessible: true, files: new Map(Object.entries(files)), paths: Object.keys(files), truncated: false }) as unknown as RepoSnapshot;
const service = (files: Record<string, string>, key: string) => evaluateServiceDepthChecks(snap(files)).find((c) => c.checkKey === key)!.status;
const operational = (files: Record<string, string>, key: string) => evaluateOperationalDepthChecks(snap(files)).find((c) => c.checkKey === key)!.status;
const backend = (files: Record<string, string>, key: string) => evaluateBackendServiceChecks(snap(files)).find((c) => c.checkKey === key)?.status;

const STRIPE = { "package.json": '{"dependencies":{"stripe":"^17"}}' };
const quiet = ["SKIPPED", "NOT_APPLICABLE", "PASS", "INCONCLUSIVE"];

describe("payments", () => {
  it("Stripe's hosted card fields are not raw card data; a card number in a request is", () => {
    expect(service({ ...STRIPE, "a.ts": `const cardNumber = elements.create("cardNumber"); const pan = 1;` }, "pay_x_no_card_data")).toBe("PASS");
    expect(service({ ...STRIPE, "a.ts": `const n = req.body.cardNumber;` }, "pay_x_no_card_data")).toBe("FAIL");
    expect(service({ ...STRIPE, "a.ts": `const { cardNumber, name } = req.body;` }, "pay_x_no_card_data")).toBe("FAIL");
    expect(service({ ...STRIPE, "a.tsx": `<input name="card_number" />` }, "pay_x_no_card_data")).toBe("FAIL");
  });
  it("a function's own params are not the request", () => {
    expect(service({ ...STRIPE, "a.ts": `stripe.charges.create({ amount: params.amount })` }, "pay_x_amount_server_side")).toBe("PASS");
    expect(service({ ...STRIPE, "a.ts": `stripe.charges.create({ amount: Number(req.body.amount) })` }, "pay_x_amount_server_side")).toBe("FAIL");
    expect(service({ ...STRIPE, "a.rb": `Stripe::Charge.create(amount: params[:amount])` }, "pay_x_amount_server_side")).toBe("FAIL");
  });
  it("'square' and an RxJS subscription are not payments", () => {
    const rx = { "package.json": "{}", "a.tsx": `<div className="aspect-square" />; const subscription = source.subscribe(next);` };
    expect(service(rx, "pay_x_no_card_data")).toBe("SKIPPED");
    expect(service({ ...rx, ...STRIPE }, "pay_x_subscription_lifecycle")).toBe("SKIPPED");
    expect(operational(rx, "payments_depth_dunning_state")).toBe("SKIPPED");
    expect(operational(rx, "payments_depth_tax_calculation")).toBe("SKIPPED");
    expect(service({ ...STRIPE, "a.ts": `stripe.checkout.sessions.create({ mode: "subscription" })` }, "pay_x_subscription_lifecycle")).toBe("WARN");
  });
  it("a refund policy page is not refund code", () => {
    for (const key of ["payments_depth_refund_authorization", "payments_depth_refund_audit"]) {
      expect(quiet, key).toContain(operational({ "refunds.tsx": `<p>We refund any order within 30 days.</p>` }, key));
      expect(operational({ "a.ts": `await stripe.refunds.create({ charge });` }, key), key).toBe("WARN");
    }
  });
});

describe("email", () => {
  it("responses, courses and a resend-code button do not send email", () => {
    const f = { "package.json": "{}", "a.ts": "const responses = courses.map(uses); const resendCode = () => {}; // resend it" };
    expect(service(f, "mail_x_reply_to_set")).toBe("SKIPPED");
    expect(service({ ...f, "b.ts": `import { SESClient } from "@aws-sdk/client-ses";` }, "mail_x_reply_to_set")).toBe("WARN");
  });
  it("BroadcastChannel and bulkCreate are not a newsletter", () => {
    const resend = { "package.json": '{"dependencies":{"resend":"^4"}}' };
    expect(service({ ...resend, "a.ts": `new BroadcastChannel("x"); Model.bulkCreate(rows);` }, "mail_x_unsubscribe_header")).toBe("SKIPPED");
    expect(service({ ...resend, "a.ts": `sendNewsletter(list)` }, "mail_x_unsubscribe_header")).toBe("WARN");
  });
});

describe("AI rules need AI code", () => {
  it("an ordinary loop is not an agent loop", () => {
    expect(operational({ "a.ts": `while (node) { node = node.next }\nfor (const x of xs) use(x);` }, "ai_safety_tool_iteration_cap")).toBe("SKIPPED");
    expect(operational({ "a.ts": `while (true) { const r = await model(); if (!r.tool_calls) break; }` }, "ai_safety_tool_iteration_cap")).toBe("WARN");
    expect(operational({ "a.ts": `streamText({ tools, stopWhen: stepCountIs(5) })` }, "ai_safety_tool_iteration_cap")).toBe("PASS");
  });
  it("a fetch to a fixed address is not model-chosen", () => {
    expect(operational({ "a.ts": `await fetch("https://api.example.com/x")` }, "ai_safety_url_egress_policy")).toBe("SKIPPED");
    expect(operational({ "a.ts": `await fetch(toolCall.url)` }, "ai_safety_url_egress_policy")).toBe("FAIL");
  });
  it("fragment and storage are not retrieval, and window.prompt is not a model prompt", () => {
    expect(operational({ "a.ts": `const fragment = storage.drag;` }, "ai_safety_remote_content_boundary")).toBe("SKIPPED");
    expect(operational({ "a.ts": `const name = window.prompt("Name?")` }, "ai_safety_sensitive_telemetry")).toBe("SKIPPED");
    expect(operational({ "a.ts": `logger.info({ prompt })` }, "ai_safety_sensitive_telemetry")).toBe("FAIL");
  });
});

describe("infrastructure", () => {
  const state = (backendBlock: string) => operational({ "main.tf": `terraform {\n  ${backendBlock}\n}` }, "infra_depth_remote_state_protection");
  it("Google Cloud and HCP Terraform state locks itself; S3 is asked, and local still FAILs", () => {
    expect(state(`backend "gcs" { bucket = "s" }`)).toBe("PASS");
    expect(state(`cloud { organization = "x" }`)).toBe("PASS");
    expect(state(`backend "s3" { dynamodb_table = "locks" }`)).toBe("PASS");
    expect(state(`backend "s3" { bucket = "s" }`)).toBe("WARN");
    expect(state(`backend "local" {}`)).toBe("FAIL");
  });
  it("probes count in either order, and one probe is still a finding", () => {
    const at = (yaml: string) => operational({ "k8s/api.yaml": `kind: Deployment\n${yaml}` }, "infra_depth_readiness_liveness");
    expect(at("livenessProbe: {}\nreadinessProbe: {}")).toBe("PASS");
    expect(at("livenessProbe: {}")).toBe("WARN");
  });
  it("a database on the private network may skip TLS; one on the internet may not", () => {
    const at = (url: string) => operational({ "docker-compose.yml": `DATABASE_URL: ${url}` }, "infra_depth_database_tls");
    expect(at("postgres://u:p@db:5432/app?sslmode=disable")).toBe("INCONCLUSIVE");
    expect(at("postgres://u:p@localhost:5432/app?sslmode=disable")).toBe("INCONCLUSIVE");
    expect(at("postgres://u:p@db.example.com:5432/app?sslmode=disable")).toBe("FAIL");
  });
  it("SameSite=Lax protects a state change", () => {
    expect(operational({ "a.ts": `app.use(session({ cookie: { sameSite: "lax" } }))` }, "auth_depth_csrf_state_change")).toBe("PASS");
    expect(operational({ "a.ts": `app.use(session({}))` }, "auth_depth_csrf_state_change")).toBe("WARN");
  });
  it("only finished production deployments are counted", () => {
    expect(productionOutcomes([
      { state: "READY", target: "production" }, { state: "ERROR", target: "production" },
      { state: "ERROR", target: null }, { state: "CANCELED", target: "production" }, { state: "BUILDING", target: "production" },
    ])).toEqual({ finished: 2, failed: 1 });
  });
});

describe("backend services", () => {
  const django = (settings: string) => ({ "manage.py": "", "app/settings.py": settings });
  it("a Django setting read from the environment is not reported as unset", () => {
    expect(backend(django(`SECURE_HSTS_SECONDS = int(os.environ["HSTS"])`), "svc_django_hsts")).toBe("INCONCLUSIVE");
    expect(backend(django(`DEBUG = False`), "svc_django_hsts")).toBe("WARN");
  });
  it("Go and Python services are read for a health check and a logger", () => {
    const go = { "go.mod": "module x", "main.go": `import "log/slog"\nhttp.HandleFunc("/healthz", ok)\nhttp.ListenAndServe(":8080", nil)` };
    expect(quiet).toContain(backend(go, "svc_health_endpoint"));
    expect(quiet).toContain(backend(go, "svc_structured_logging"));
  });
  it("a commented-out force_ssl is off, and a placeholder key is not a secret", () => {
    const rails = (line: string) => ({ Gemfile: "gem 'rails'", "config/environments/production.rb": `Rails.application.configure do\n  ${line}\nend` });
    expect(backend(rails("# config.force_ssl = true"), "svc_rails_force_ssl")).toBe("WARN");
    expect(backend(rails("config.force_ssl = true"), "svc_rails_force_ssl")).toBe("PASS");
    const env = (line: string) => ({ "package.json": '{"dependencies":{"express":"5"}}', "server.js": "app.listen(3000)", ".env.example": line });
    expect(backend(env("API_KEY=sk-your-key-here"), "svc_env_example_no_secrets")).toBe("PASS");
    expect(backend(env("API_KEY=Zk39fjQ0a8Lm22XvPq"), "svc_env_example_no_secrets")).toBe("FAIL");
  });
});

describe("words that only look like a feature", () => {
  const app = (code: string) => ({ "package.json": "{}", "src/a.ts": code });
  it("array.push is not a notification, and 'usage' or 'parameter' is not metering", () => {
    const plain = app(`const rows = []; rows.push(1); // usage: pass a parameter`);
    expect(operational(plain, "saas_depth_notification_preferences")).toBe("SKIPPED");
    expect(operational(plain, "saas_depth_usage_meter_idempotency")).toBe("SKIPPED");
    expect(operational(app(`await sendEmail(message);`), "saas_depth_notification_preferences")).toBe("WARN");
    expect(operational(app(`account.credits -= request.units;`), "saas_depth_usage_meter_idempotency")).toBe("WARN");
  });
  it("'feedback' is not a feed", () => {
    expect(operational(app(`export const feedback = "thanks"; const dashboard = 1;`), "perf_depth_render_containment")).toBe("SKIPPED");
  });
  it("a logger is not a leak; a secret handed to it is", () => {
    const key = "obs_depth_structured_redaction";
    expect(operational(app(`logger.info("password reset sent", { userId });`), key)).toBe("INCONCLUSIVE");
    expect(operational(app(`logger.info({ password }, "login");`), key)).toBe("FAIL");
    expect(operational(app("logger.info(`token ${accessToken}`);"), key)).toBe("FAIL");
    expect(operational(app(`pino({ redact: ["password"] }); logger.info("ready");`), key)).toBe("PASS");
  });
});

it("an SLO is asked of a team that runs monitoring, not of every repo with an api folder", () => {
  expect(operational({ "package.json": "{}", "src/api.ts": `export const server = 1;` }, "obs_depth_slo_versioned")).toBe("SKIPPED");
  expect(operational({ "package.json": "{}", "ops/alerts.yml": `alertmanager: enabled` }, "obs_depth_slo_versioned")).toBe("WARN");
});
