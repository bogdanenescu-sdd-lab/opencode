import { describe, expect, test } from "bun:test"
import { detectorNames, findMatches, type DetectorName } from "./detectors.js"

const found = (text: string, kinds: readonly DetectorName[] = detectorNames) =>
  findMatches(text, kinds).map((match) => `${match.kind}:${match.value}`)

describe("findMatches", () => {
  test("finds email addresses", () => {
    expect(found("write to ana.popescu+billing@example.co.uk today")).toEqual([
      "email:ana.popescu+billing@example.co.uk",
    ])
  })

  test("finds international phone numbers, and leaves bare digit runs to code", () => {
    expect(found("call +40 712 345 678 or +44 (20) 7946 0958")).toEqual([
      "phone:+40 712 345 678",
      "phone:+44 (20) 7946 0958",
    ])
    expect(found("retry 3 times, port 51998, id 0712345678")).toEqual([])
  })

  test("finds IBANs that pass the mod-97 check, with or without spaces", () => {
    expect(found("RO49 AAAA 1B31 0075 9384 0000 and DE89370400440532013000")).toEqual([
      "iban:RO49 AAAA 1B31 0075 9384 0000",
      "iban:DE89370400440532013000",
    ])
    expect(found("RO48 AAAA 1B31 0075 9384 0000")).toEqual([])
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

  test("finds a Romanian CNP with a real date, county and check digit", () => {
    expect(found("CNP 1800101400016 and 2951231123450")).toEqual([
      "national-id:1800101400016",
      "national-id:2951231123450",
    ])
    // A wrong check digit, an impossible date, and a timestamp are left alone.
    expect(found("1800101400017 1801301400016 1796195874102")).toEqual([])
  })

  test("looks only for the kinds asked for", () => {
    expect(found("ana@example.com +40 712 345 678", ["phone"])).toEqual(["phone:+40 712 345 678"])
  })

  test("keeps one match where kinds overlap, the earlier and longer", () => {
    const matches = findMatches("4111111111111111", detectorNames)
    expect(matches.map((match) => match.kind)).toEqual(["card"])
  })
})
