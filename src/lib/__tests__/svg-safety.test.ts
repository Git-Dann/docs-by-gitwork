import { describe, expect, it } from "vitest";
import { isPassiveSvg } from "@/lib/svg-safety";

describe("isPassiveSvg (§435)", () => {
  it("accepts an ordinary logo, entities in its text included", () => {
    expect(isPassiveSvg('<svg xmlns="http://www.w3.org/2000/svg"><title>Acme &#169;</title><path d="M0 0h10v10z" fill="#123"/><use href="#a"/></svg>')).toBe(true);
  });
  it.each([
    ["script", "<svg><script>alert(1)</script></svg>"],
    ["split / spaced script", "<svg>< script >x</script ></svg>"],
    ["foreignObject", "<svg><foreignObject><div/></foreignObject></svg>"],
    ["event handler", '<svg onload="x()"></svg>'],
    ["javascript link", '<svg><a href="javascript:x()"><rect/></a></svg>'],
    ["entity-encoded link", '<svg><a href="&#106;avascript:x()"><rect/></a></svg>'],
    ["iframe", "<svg><iframe src=x></iframe></svg>"],
  ])("refuses %s", (_name, svg) => {
    expect(isPassiveSvg(svg)).toBe(false);
  });
});
