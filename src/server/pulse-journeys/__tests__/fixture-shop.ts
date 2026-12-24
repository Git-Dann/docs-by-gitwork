/** A small shop served on this machine, with the ways a real one breaks behind switches. */
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

export const EMAIL = "shopper@example.test";
export const PASSWORD = "c0rrect-Horse&Battery/9";

export interface Shop {
  origin: string;
  port: number;
  server: Server;
  /** Switches a test flips. */
  set: { basketBroken: boolean; addLabel: string; slowMs: number };
  /** Every non-GET that reached the shop. */
  posts: { path: string; body: string }[];
  close(): Promise<void>;
}

const page = (title: string, body: string, head = "") =>
  `<!doctype html><html lang="en"><head><title>${title}</title><meta name="viewport" content="width=device-width">${head}<style>body{font:16px sans-serif;margin:16px}.cover{position:fixed;inset:0;background:#fffc}</style></head><body>
  <nav><a href="/">Tiny Shop</a> <a href="/products/red-kettle">Red kettle</a> <a href="/login">Sign in</a> <a href="/signup">Create account</a> <a href="/contact">Contact us</a> <a href="/basket">Basket</a></nav>${body}</body></html>`;

export async function startShop(): Promise<Shop> {
  const set = { basketBroken: false, addLabel: "Add to basket", slowMs: 1200 };
  const posts: Shop["posts"] = [];
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://shop");
    const signedIn = /session=ok/.test(req.headers.cookie ?? "");
    const inBasket = /basket=1/.test(req.headers.cookie ?? "");
    const send = (html: string, status = 200, headers: Record<string, string> = {}) => { res.writeHead(status, { "content-type": "text/html; charset=utf-8", ...headers }); res.end(html); };
    let body = "";
    req.on("data", (c) => { body += c; });
    req.on("end", () => {
      if (req.method !== "GET") posts.push({ path: url.pathname, body });
      const form = new URLSearchParams(body);
      const route = `${req.method} ${url.pathname}`;
      if (route === "GET /") return send(page("Tiny Shop | Home", `<h1>Kettles for small kitchens</h1><form action="/search" role="search"><input type="search" name="q" placeholder="Search the shop"></form>`));
      if (route === "GET /search") return send(page("Search", `<h1>Results for ${url.searchParams.get("q")}</h1><p>1 thing found</p>`));
      if (route === "GET /login") return send(page("Sign in", `<h1>Welcome back</h1><form method="post" action="/login"><label for=e>Email address</label><input id=e name=email type=email><label for=p>Password</label><input id=p name=password type=password><button>Sign in</button></form>`));
      if (route === "POST /login") {
        if (form.get("email") === EMAIL && form.get("password") === PASSWORD) return send("", 303, { location: "/account", "set-cookie": "session=ok; Path=/" });
        // The worst kind of page: it says the password back, whole, split up and in a script error.
        const pw = (form.get("password") ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;");
        return send(page("Sign in", `<h1>Welcome back</h1><p id=err>Sorry, ${pw} is the wrong password for ${form.get("email")}</p><p>You typed <b>${pw.slice(0, 5)}</b><i>${pw.slice(5)}</i></p>
          <form method="post" action="/login"><label for=e>Email address</label><input id=e name=email type=email value="${form.get("email")}"><label for=p>Password</label><input id=p name=password type=text value="${pw}"><button>Sign in</button></form>
          <script>console.error("login failed for " + ${JSON.stringify(form.get("password"))}); fetch("/log/" + encodeURIComponent(${JSON.stringify(form.get("password"))}) + "?p=" + encodeURIComponent(${JSON.stringify(form.get("password"))})); throw new Error("bad password " + ${JSON.stringify(form.get("password"))})</script>`), 200);
      }
      if (route === "GET /account") return signedIn ? send(page("Your account", `<h1>Hello</h1><p>Signed in as ${EMAIL.toUpperCase()}</p><a href="/logout">Sign out</a>`)) : send("", 303, { location: "/login" });
      if (route === "GET /products/red-kettle") return send(page("Red kettle", `<h1>Red kettle</h1><p>£20</p><button id=add>${set.addLabel}</button><p id=msg></p><script>document.getElementById('add').onclick=async()=>{const r=await fetch('/api/basket',{method:'POST',body:'kettle'}); if(!r.ok){console.error('basket failed',r.status); return} document.cookie='basket=1; path=/'; document.getElementById('msg').textContent='Added to your basket'}</script>`));
      if (route === "POST /api/basket") return send(set.basketBroken ? "no" : "ok", set.basketBroken ? 500 : 200);
      if (route === "GET /basket") return send(page("Basket", inBasket ? `<h1>Your basket</h1><p>Red kettle</p><form method=post action=/checkout><button name=checkout>Check out</button></form>` : `<h1>Your basket is empty</h1>`));
      if (route === "POST /checkout") return send("", 303, { location: "/checkout" });
      if (route === "GET /checkout") return send(page("Checkout", `<h1>Checkout</h1><form method=post action=/order><label>Card number <input name=card></label><button>Place order</button></form>`));
      if (route === "POST /order") return send(page("Thanks", `<h1>Order placed</h1>`));
      if (route === "GET /contact") return send(page("Contact", `<h1>Contact us</h1><form id=c><label>Your name <input name=name></label><label>Email <input name=email type=email></label><label>Message <textarea name=message></textarea></label><label>Topic <select name=topic><option value="">Pick one</option><option value=o>Orders</option><option value=r>Returns</option></select></label><label><input type=checkbox name=ok> I agree to be contacted</label><button>Send message</button> <span id=fake style="cursor:pointer">Quick send</span></form>
        <script>const go=()=>fetch('/api/contact',{method:'POST',body:new URLSearchParams(new FormData(document.getElementById('c')))}).then(()=>{document.getElementById('fake').textContent='sent'}); document.getElementById('c').onsubmit=(e)=>{e.preventDefault();go()}; document.getElementById('fake').onclick=go</script>`));
      if (route === "POST /api/contact") return send("ok");
      if (route === "GET /signup") return send(page("Create account", `<h1>Create your account</h1><form method=post action=/signup><input name=email type=email placeholder="Email"><input name=pw type=password placeholder="Choose a password"><button>Create account</button></form>`));
      if (route === "GET /slow") return void setTimeout(() => send(page("Slow", `<h1>Worth the wait</h1><div id=late></div><script>setTimeout(()=>{document.getElementById('late').innerHTML='<button>Late button</button>'},700)</script>`)), set.slowMs);
      if (route === "GET /dialog") return send(page("Dialog", `<h1>Dialogs</h1><button onclick="alert('Special offer today'); document.getElementById('d').textContent='after the message'">Show offer</button><button onclick="document.getElementById('d').textContent = confirm('Remove everything?') ? 'removed' : 'kept'">Empty list</button><p id=d></p>`));
      if (route === "GET /away") return send(page("Away", `<h1>Links out</h1><a href="http://localhost:${(server.address() as AddressInfo).port}/">Our partner</a> <a href="/account" target="_blank">New tab</a> <a href="/file.zip">Price list</a> <a href="/missing">Old page</a>`));
      if (route === "GET /file.zip") { res.writeHead(200, { "content-type": "application/zip", "content-disposition": "attachment; filename=file.zip" }); return void res.end("PK"); }
      if (route === "GET /frame") return send(page("Framed", `<h1>Book a visit</h1><iframe src="/frame-inner" width=400 height=300></iframe>`));
      if (route === "GET /frame-inner") return send(`<!doctype html><body><label>Postcode <input id=pc></label><button onclick="document.getElementById('o').textContent='We come to '+document.getElementById('pc').value">Check area</button><p id=o></p></body>`);
      if (route === "GET /covered") return send(page("Covered", `<h1>Covered</h1><button onclick="document.getElementById('d').textContent='pressed'">Continue</button><button disabled>Finish</button><p id=d></p><div class=cover id=cb><p>We use cookies to improve things</p><button onclick="document.getElementById('cb').remove()">Reject all</button><button onclick="document.getElementById('cb').remove()">Accept all</button></div>`));
      if (route === "GET /human") return send(`<!doctype html><title>Just a moment...</title><body><h1>Verify you are human</h1></body>`);
      if (route === "GET /blocked") return send("Access denied", 403);
      if (route === "GET /wall") return send("no", 403, { "cf-mitigated": "challenge" });
      if (route === "GET /inner") return send(page("SSRF", `<h1>Pictures</h1><img src="http://169.254.169.254/latest/meta-data/"><script>fetch("http://10.0.0.1/admin").catch(()=>{document.body.append(' could not reach it')})</script>`));
      return send(page("Not found", "<h1>Not here</h1>"), 404);
    });
  });
  await new Promise<void>((r) => server.listen(0, "0.0.0.0", r));
  const port = (server.address() as AddressInfo).port;
  return { origin: `http://127.0.0.1:${port}`, port, server, set, posts, close: () => new Promise((r) => { server.closeAllConnections(); server.close(() => r()); }) };
}
