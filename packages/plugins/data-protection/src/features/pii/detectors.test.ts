import { describe, expect, test } from "bun:test"
import { detectorNames, findMatches, type DetectorName } from "./detectors.js"
import { SCHEMES } from "./national-ids.js"

const found = (text: string, kinds: readonly DetectorName[] = detectorNames) =>
  findMatches(text, kinds).map((match) => `${match.kind}:${match.value}`)

describe("findMatches", () => {
  test("finds email addresses", () => {
    expect(found("write to ana.example+billing@example.co.uk today")).toEqual([
      "email:ana.example+billing@example.co.uk",
    ])
  })

  test("finds international phone numbers, and leaves bare digit runs to code", () => {
    expect(found("call +49 30 1234 5678 or +44 (20) 7946 0958")).toEqual([
      "phone:+49 30 1234 5678",
      "phone:+44 (20) 7946 0958",
    ])
    expect(found("retry 3 times, port 51998, id 0712345678")).toEqual([])
  })

  test("finds IBANs that pass the mod-97 check, with or without spaces", () => {
    expect(found("FR14 2004 1010 0505 0001 3M02 606 and DE89370400440532013000")).toEqual([
      "iban:FR14 2004 1010 0505 0001 3M02 606",
      "iban:DE89370400440532013000",
    ])
    expect(found("FR15 2004 1010 0505 0001 3M02 606")).toEqual([])
  })

  test("finds card numbers that pass the Luhn check and start as card networks do", () => {
    expect(found("Visa 4111 1111 1111 1111, Amex 378282246310005, MC 5555-5555-5555-4444")).toEqual([
      "card:4111 1111 1111 1111",
      "card:378282246310005",
      "card:5555-5555-5555-4444",
    ])
    // A Luhn failure, and a millisecond timestamp, are left alone.
    expect(found("4111 1111 1111 1112 at 1796195874102")).toEqual([])
  })

  test("finds public IPv4 addresses and leaves private, loopback and documentation ones", () => {
    expect(found("8.8.8.8 and 151.101.1.69")).toEqual(["ip:8.8.8.8", "ip:151.101.1.69"])
    expect(
      found(
        "127.0.0.1 10.0.0.1 172.16.4.2 192.168.1.20 100.89.0.10 169.254.1.1 192.0.2.1 203.0.113.9 0.0.0.0 999.1.1.1",
      ),
    ).toEqual([])
  })

  test("finds a national identification number of every EU member state, and only with its check right", () => {
    // A valid example of each state's number; where its checks alone would also pass ordinary numbers, after a label.
    const examples: Record<string, string> = {
      AT: "1237010180",
      BE: "85.07.30-033.28",
      BG: "7523169263",
      CY: "ID card number 1234567",
      CZ: "710319/2745",
      DE: "Steuer-ID 86095742719",
      DK: "CPR 211062-5629",
      EE: "37605030299",
      ES: "12345678Z",
      FI: "131052-308T",
      FR: "295109912611193",
      GR: "01013099997",
      HR: "OIB 69435151530",
      HU: "TAJ 037687210",
      IE: "1234567TW",
      IT: "RSSMRA85T10A562S",
      LT: "33309240064",
      LU: "1983081246785",
      LV: "personas kods 161175-19997",
      MT: "ID card number 1234567M",
      NL: "BSN 111222333",
      PL: "44051401359",
      PT: "NIF 123456789",
      RO: "1800101400016",
      SE: "811218-9876",
      SI: "0101006500006",
      SK: "710319/2745",
    }
    expect(Object.keys(examples).sort()).toEqual(Object.keys(SCHEMES).sort())
    for (const [state, text] of Object.entries(examples)) {
      const value = text.split(" ").at(-1) ?? ""
      expect([state, found(text, ["national-id"])]).toEqual([state, [`national-id:${value}`]])
    }
    // The same numbers with their check changed are left alone (the states without a check excepted).
    for (const [state, text] of Object.entries(examples).filter(([state]) => !["CY", "MT", "DK"].includes(state))) {
      const last = text.at(-1) ?? ""
      const changed = /\d/.test(last) ? String((Number(last) + 1) % 10) : last === "Z" ? "A" : String.fromCharCode(last.charCodeAt(0) + 1)
      expect([state, found(text.slice(0, -1) + changed, ["national-id"])]).toEqual([state, []])
    }
    // Without its label, a number whose checks are weak is an ordinary number: an order, a count, a timestamp.
    for (const state of Object.keys(examples).filter((state) => SCHEMES[state]?.needsLabel === true))
      expect([state, found(`order ${examples[state]?.split(" ").at(-1)} shipped`, ["national-id"])]).toEqual([state, []])
    // Timestamps, dates and decimals are left alone; a birth number without its slash only after its label.
    expect(found("1796195874102 1778260814 1801301400016 2026-12-06 build 20261206101500 m = 0.1055613458", ["national-id"])).toEqual([])
    expect(found("7103192745", ["national-id"])).toEqual([])
    expect(found("rodné číslo 7103192745", ["national-id"])).toEqual(["national-id:7103192745"])
  })

  test("looks only for the kinds asked for", () => {
    expect(found("ana@example.com +49 30 1234 5678", ["phone"])).toEqual(["phone:+49 30 1234 5678"])
  })

  test("keeps one match where kinds overlap, the earlier and longer", () => {
    const matches = findMatches("4111111111111111", detectorNames)
    expect(matches.map((match) => match.kind)).toEqual(["card"])
  })
})
