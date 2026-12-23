import { describe, expect, it } from "vitest";
import { parsePhone, readPhoneInput } from "../countries";

describe("readPhoneInput", () => {
  it("takes the country from a pasted international number", () => {
    expect(readPhoneInput("GB", "+353 1 234 5678")).toEqual({ iso: "IE", national: "1 234 5678" });
    expect(readPhoneInput("FR", "0044 7903 076159")).toEqual({ iso: "GB", national: "7903 076159" });
    expect(readPhoneInput("GB", "+44 (0)7903 076159")).toEqual({ iso: "GB", national: "7903 076159" });
  });
  it("leaves a national number with the country already chosen", () => {
    expect(readPhoneInput("GB", "07903 076159")).toEqual({ iso: "GB", national: "7903 076159" });
    expect(readPhoneInput("CA", "+1 416 555 0100")).toEqual({ iso: "CA", national: "416 555 0100" });
    expect(readPhoneInput("GB", "+")).toEqual({ iso: "GB", national: "+" });
  });
  it("reads a bare +1 as the US and +7 as Russia", () => {
    expect(parsePhone("+1 416 555 0100").iso).toBe("US");
    expect(parsePhone("+7 495 000 0000").iso).toBe("RU");
  });
});
