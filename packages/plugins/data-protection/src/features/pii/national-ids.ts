// National identification numbers of the EU member states, as data: one entry per state (ISO 3166 code), each the
// same way. GDPR is EU-wide law, so no state is singled out.
//
// A number is found by its pattern and accepted only after its own checks: the check digit or letter where the state
// has one, and the birth date it holds where it holds one. Where those checks are weak (plain digits with a check that
// one number in ten or eleven passes) or absent, the number is accepted only after a word that names it (`labels`)
// within a few words before it, so code, order numbers and timestamps are left alone.

export interface Scheme {
  /** The number's usual name(s) in the state, used as labels too. */
  readonly names: readonly string[]
  /** Finds candidates in text (global). */
  readonly pattern: RegExp
  /** The state's own checks on a candidate. */
  readonly valid: (value: string) => boolean
  /** Accept only after a label (for every value, or the values it names): the checks alone would also pass ordinary numbers. */
  readonly needsLabel?: boolean | ((value: string) => boolean)
}

/** Words that name a national identification number in general, in addition to each scheme's own names. */
export const GENERAL_LABELS = ["national id", "national identification", "identification number", "personal number", "personal id", "id number", "id no"]

export const SCHEMES: Record<string, Scheme> = {
  AT: { names: ["SVNR", "Sozialversicherungsnummer"], pattern: /\b\d{4} ?\d{6}\b/g, valid: atSvnr },
  BE: { names: ["Rijksregisternummer", "numéro de registre national", "INSZ", "NISS"], pattern: /\b\d{2}\.?\d{2}\.?\d{2}-?\d{3}\.?\d{2}\b/g, valid: beRrn },
  BG: { names: ["EGN", "ЕГН"], pattern: /\b\d{10}\b/g, valid: bgEgn },
  CY: { names: ["ID card number", "αριθμός ταυτότητας"], pattern: /\b\d{4,10}\b/g, valid: () => true, needsLabel: true },
  CZ: { names: ["rodné číslo", "RČ"], pattern: /\b\d{6}(?:\/\d{3,4}|\d{4})\b/g, valid: czSkBirthNumber, needsLabel: withoutSlash },
  DE: { names: ["Steuer-ID", "Steueridentifikationsnummer", "IdNr"], pattern: /\b\d{2} ?\d{3} ?\d{3} ?\d{3}\b/g, valid: deTaxId, needsLabel: true },
  DK: { names: ["CPR", "CPR-nummer", "personnummer"], pattern: /\b\d{6}-?\d{4}\b/g, valid: dkCpr, needsLabel: true },
  EE: { names: ["isikukood"], pattern: /\b[1-6]\d{10}\b/g, valid: balticPersonalCode },
  ES: { names: ["DNI", "NIE", "NIF"], pattern: /\b[XYZ]?\d{7,8}-?[A-Z]\b/g, valid: esDniNie },
  FI: { names: ["henkilötunnus", "HETU", "personbeteckning"], pattern: /\b\d{6}[-+A-FU-Y]\d{3}[0-9A-Y]\b/g, valid: fiHetu },
  FR: { names: ["NIR", "numéro de sécurité sociale", "INSEE"], pattern: /\b[12] ?\d{2} ?\d{2} ?(?:\d{2}|2[AB]) ?\d{3} ?\d{3} ?\d{2}\b/g, valid: frNir },
  GR: { names: ["AMKA", "ΑΜΚΑ"], pattern: /\b\d{11}\b/g, valid: grAmka },
  HR: { names: ["OIB"], pattern: /\b\d{11}\b/g, valid: mod11x10, needsLabel: true },
  HU: { names: ["TAJ", "TAJ szám"], pattern: /\b\d{3}[ -]?\d{3}[ -]?\d{3}\b/g, valid: huTaj, needsLabel: true },
  IE: { names: ["PPS", "PPSN", "PPS number"], pattern: /\b\d{7}[A-W][ABWTXZ]?\b/g, valid: iePps },
  IT: { names: ["codice fiscale", "CF"], pattern: /\b[A-Z]{6}\d{2}[A-EHLMPRST]\d{2}[A-Z]\d{3}[A-Z]\b/g, valid: itCodiceFiscale },
  LT: { names: ["asmens kodas"], pattern: /\b[1-6]\d{10}\b/g, valid: balticPersonalCode },
  LU: { names: ["matricule", "numéro d'identification national"], pattern: /\b\d{13}\b/g, valid: luMatricule },
  LV: { names: ["personas kods"], pattern: /\b\d{6}-?\d{5}\b/g, valid: lvPersonalCode, needsLabel: true },
  MT: { names: ["ID card number", "Identity Card"], pattern: /\b\d{1,7}[MGAPLHBZ]\b/g, valid: () => true, needsLabel: true },
  NL: { names: ["BSN", "burgerservicenummer", "sofinummer"], pattern: /\b\d{9}\b/g, valid: nlBsn, needsLabel: true },
  PL: { names: ["PESEL"], pattern: /\b\d{11}\b/g, valid: plPesel },
  PT: { names: ["NIF", "número de identificação fiscal", "NIC"], pattern: /\b\d{9}\b/g, valid: ptNif, needsLabel: true },
  RO: { names: ["CNP", "cod numeric personal"], pattern: /\b[1-8]\d{12}\b/g, valid: roCnp },
  SE: { names: ["personnummer", "samordningsnummer"], pattern: /\b(?:\d{2})?\d{6}[-+]\d{4}\b/g, valid: sePersonnummer },
  SI: { names: ["EMŠO", "EMSO"], pattern: /\b\d{13}\b/g, valid: siEmso },
  SK: { names: ["rodné číslo", "RČ"], pattern: /\b\d{6}(?:\/\d{3,4}|\d{4})\b/g, valid: czSkBirthNumber, needsLabel: withoutSlash },
}

/** Written without its slash, a birth number is ten plain digits, like a timestamp: it needs its label then. */
function withoutSlash(value: string) {
  return !value.includes("/")
}

// -- shared checks --------------------------------------------------------------------------------------------------

function digitsOf(value: string) {
  return value.replace(/\D/g, "")
}

function weighted(digits: string, weights: readonly number[]) {
  return weights.reduce((sum, weight, index) => sum + weight * Number(digits[index]), 0)
}

/** A real calendar date. */
function isDate(year: number, month: number, day: number) {
  const date = new Date(Date.UTC(year, month - 1, day))
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
}

/** Luhn: the sum of the digits with every second one from the right doubled ends in 0. */
function luhn(digits: string) {
  const sum = [...digits].reverse().reduce((total, char, index) => {
    const digit = Number(char)
    if (index % 2 === 0) return total + digit
    return total + (digit * 2 > 9 ? digit * 2 - 9 : digit * 2)
  }, 0)
  return sum % 10 === 0
}

/** ISO 7064 MOD 11,10, whose last digit is the check digit. */
function mod11x10(value: string) {
  const digits = digitsOf(value)
  let product = 10
  for (const char of digits.slice(0, -1)) {
    const sum = (Number(char) + product) % 10 || 10
    product = (sum * 2) % 11
  }
  return (11 - product) % 10 === Number(digits.at(-1))
}

// -- each state's checks -----------------------------------------------------------------------------------------

/**
 * Four digits whose fourth is the check digit (weights 3 7 9 . 5 8 4 2 1 6, by 11), then the birth date DDMMYY. A
 * number given to someone whose date is not known (day or month 0 or 13+) is not found: its check alone is too weak.
 */
function atSvnr(value: string) {
  const digits = digitsOf(value)
  if (digits.length !== 10 || digits[0] === "0") return false
  const check = weighted(digits, [3, 7, 9, 0, 5, 8, 4, 2, 1, 6]) % 11
  if (check === 10 || check !== Number(digits[3])) return false
  return isDate(2000, Number(digits.slice(6, 8)), Number(digits.slice(4, 6)))
}

/** YYMMDD, a serial, and 97 minus the remainder by 97 of the first nine digits (with a 2 before them from 2000). */
function beRrn(value: string) {
  const digits = digitsOf(value)
  if (digits.length !== 11) return false
  const body = digits.slice(0, 9)
  const check = Number(digits.slice(9))
  return 97 - (Number(body) % 97) === check || 97 - (Number(`2${body}`) % 97) === check
}

/** YYMMDD (month + 20 before 1900, + 40 from 2000), a serial, and the check digit (weights 2 4 8 5 10 9 7 3 6). */
function bgEgn(value: string) {
  const digits = digitsOf(value)
  const year = Number(digits.slice(0, 2))
  const coded = Number(digits.slice(2, 4))
  const [century, month] = coded > 40 ? [2000, coded - 40] : coded > 20 ? [1800, coded - 20] : [1900, coded]
  if (!isDate(century + year, month, Number(digits.slice(4, 6)))) return false
  const check = (weighted(digits, [2, 4, 8, 5, 10, 9, 7, 3, 6]) % 11) % 10
  return check === Number(digits[9])
}

/**
 * YYMMDD (month + 50 for women, + 20 or + 70 from 2004), then four digits, the ten dividing by 11; before 1954 three
 * digits and no check, found only when written with the slash.
 */
function czSkBirthNumber(value: string) {
  const digits = digitsOf(value)
  const coded = Number(digits.slice(2, 4))
  const month = coded > 70 ? coded - 70 : coded > 50 ? coded - 50 : coded > 20 ? coded - 20 : coded
  const short = Number(digits.slice(0, 2))
  if (digits.length === 9) return isDate(1900 + short, month, Number(digits.slice(4, 6))) && short < 54
  if (digits.length !== 10) return false
  const year = short < 54 ? 2000 + short : 1900 + short
  if (!isDate(year, month, Number(digits.slice(4, 6)))) return false
  const rest = Number(digits.slice(0, 9)) % 11
  return Number(digits) % 11 === 0 || (rest === 10 && digits[9] === "0")
}

/** Eleven digits, the first not 0, ISO 7064 MOD 11,10. */
function deTaxId(value: string) {
  const digits = digitsOf(value)
  return digits.length === 11 && digits[0] !== "0" && mod11x10(digits)
}

/** DDMMYY and four digits (the check digit was given up in 2007): a real date. */
function dkCpr(value: string) {
  const digits = digitsOf(value)
  const day = Number(digits.slice(0, 2))
  const month = Number(digits.slice(2, 4))
  return digits.length === 10 && isDate(2000, month, day)
}

/** Estonia and Lithuania: GYYMMDD, a serial, and the check digit (weights 1..9 1, then 3..9 1 2 3, by 11). */
function balticPersonalCode(value: string) {
  const digits = digitsOf(value)
  const gender = Number(digits[0])
  const century = 1800 + Math.floor((gender - 1) / 2) * 100
  if (!isDate(century + Number(digits.slice(1, 3)), Number(digits.slice(3, 5)), Number(digits.slice(5, 7)))) return false
  let check = weighted(digits, [1, 2, 3, 4, 5, 6, 7, 8, 9, 1]) % 11
  if (check === 10) check = weighted(digits, [3, 4, 5, 6, 7, 8, 9, 1, 2, 3]) % 11
  if (check === 10) check = 0
  return check === Number(digits[10])
}

/** DNI: eight digits and a letter; NIE: X, Y or Z (0, 1, 2) and seven digits and the letter. The letter is the number by 23. */
function esDniNie(value: string) {
  const compact = value.replace("-", "")
  const letter = compact.at(-1) ?? ""
  const number = compact.slice(0, -1).replace(/^X/, "0").replace(/^Y/, "1").replace(/^Z/, "2")
  if (!/^\d{8}$/.test(number)) return false
  return "TRWAGMYFPDXBNJZSQVHLCKE"[Number(number) % 23] === letter
}

/** DDMMYY, the century sign, a serial and the check character: the nine digits by 31. */
function fiHetu(value: string) {
  const sign = value[6] ?? ""
  const century = sign === "+" ? 1800 : "-UVWXY".includes(sign) ? 1900 : 2000
  if (!isDate(century + Number(value.slice(4, 6)), Number(value.slice(2, 4)), Number(value.slice(0, 2)))) return false
  const number = Number(value.slice(0, 6) + value.slice(7, 10))
  return "0123456789ABCDEFHJKLMNPRSTUVWXY"[number % 31] === value[10]
}

/** Sex, YY, MM, the department (2A and 2B for Corsica), commune, serial, and 97 minus the number by 97. */
function frNir(value: string) {
  const compact = value.replace(/ /g, "")
  const month = Number(compact.slice(3, 5))
  if (!((month >= 1 && month <= 12) || (month >= 20 && month <= 42) || (month >= 50 && month <= 99))) return false
  const body = compact.slice(0, 13).replace("2A", "19").replace("2B", "18")
  const key = Number(compact.slice(13))
  return 97 - Number(BigInt(body) % 97n) === key
}

/** DDMMYY and five digits; the whole passes Luhn. */
function grAmka(value: string) {
  const digits = digitsOf(value)
  return isDate(2000, Number(digits.slice(2, 4)), Number(digits.slice(0, 2))) && luhn(digits)
}

/** Nine digits; the first eight weighted 3 7 3 7 ... add up, by 10, to the ninth. */
function huTaj(value: string) {
  const digits = digitsOf(value)
  return digits.length === 9 && weighted(digits, [3, 7, 3, 7, 3, 7, 3, 7]) % 10 === Number(digits[8])
}

/** Seven digits weighted 8..2, the second letter weighted 9, by 23, give the check letter (0 is W). */
function iePps(value: string) {
  const second = value[8]
  const extra = second && second !== "W" ? (second.charCodeAt(0) - 64) * 9 : 0
  const total = weighted(value, [8, 7, 6, 5, 4, 3, 2]) + extra
  return "WABCDEFGHIJKLMNOPQRSTUV"[total % 23] === value[7]
}

const ODD: Record<string, number> = Object.fromEntries(
  [1, 0, 5, 7, 9, 13, 15, 17, 19, 21, 2, 4, 18, 20, 11, 3, 6, 8, 12, 14, 16, 10, 22, 25, 24, 23].flatMap((score, index) => [
    [String.fromCharCode(65 + index), score],
    ...(index < 10 ? [[String(index), score]] : []),
  ]),
)

/** Surname, name, YY, month letter, day (+ 40 for women), place, and the check letter from the 15 characters before it. */
function itCodiceFiscale(value: string) {
  const day = Number(value.slice(9, 11))
  if (!((day >= 1 && day <= 31) || (day >= 41 && day <= 71))) return false
  const total = [...value.slice(0, 15)].reduce((sum, char, index) => {
    // Positions are counted from 1: odd ones use the table, even ones the plain value.
    if (index % 2 === 0) return sum + (ODD[char] ?? 0)
    return sum + (/\d/.test(char) ? Number(char) : char.charCodeAt(0) - 65)
  }, 0)
  return String.fromCharCode(65 + (total % 26)) === value[15]
}

/** YYYYMMDD, a serial, a Luhn check digit and a Verhoeff check digit, each on the first eleven digits. */
function luMatricule(value: string) {
  const year = Number(value.slice(0, 4))
  if (!isDate(year, Number(value.slice(4, 6)), Number(value.slice(6, 8))) || year < 1900) return false
  const body = value.slice(0, 11)
  return luhn(body + value[11]) && verhoeff(body + value[12])
}

/** Before 2017: DDMMYY, the century digit, a serial and a check digit; since then 32 and nine digits, no check. */
function lvPersonalCode(value: string) {
  const digits = digitsOf(value)
  if (digits.length !== 11) return false
  if (digits.startsWith("32")) return true
  const check = (1101 - weighted(digits, [1, 6, 3, 7, 9, 10, 5, 8, 4, 2])) % 11
  return isDate(2000, Number(digits.slice(2, 4)), Number(digits.slice(0, 2))) && check === Number(digits[10])
}

/** Nine digits weighted 9..2, minus the last digit, divide by 11 (the "11-proef"). */
function nlBsn(value: string) {
  const digits = digitsOf(value)
  return (weighted(digits, [9, 8, 7, 6, 5, 4, 3, 2]) - Number(digits[8])) % 11 === 0 && digits !== "000000000"
}

/** YYMMDD (month + 80, 0, 20, 40, 60 by century), a serial, and the check digit (weights 1 3 7 9, by 10). */
function plPesel(value: string) {
  const coded = Number(value.slice(2, 4))
  const offset = Math.floor(coded / 20) * 20
  const century = { 80: 1800, 0: 1900, 20: 2000, 40: 2100, 60: 2200 }[offset]
  if (century === undefined || !isDate(century + Number(value.slice(0, 2)), coded - offset, Number(value.slice(4, 6)))) return false
  const check = (10 - (weighted(value, [1, 3, 7, 9, 1, 3, 7, 9, 1, 3]) % 10)) % 10
  return check === Number(value[10])
}

/** Nine digits, the first 1, 2, 3, 5, 6, 8 or 9; weights 9..2 by 11 give the check digit. */
function ptNif(value: string) {
  if (!/^[1235689]/.test(value)) return false
  const rest = weighted(value, [9, 8, 7, 6, 5, 4, 3, 2]) % 11
  return (rest < 2 ? 0 : 11 - rest) === Number(value[8])
}

/** Sex and century digit, YYMMDD, a county from 01 to 52, a serial, and the check digit (weights 2 7 9 1 4 6 3 5 8 2 7 9). */
function roCnp(value: string) {
  const sex = Number(value[0])
  const century = sex <= 2 ? 1900 : sex <= 4 ? 1800 : sex <= 6 ? 2000 : 1900
  if (!isDate(century + Number(value.slice(1, 3)), Number(value.slice(3, 5)), Number(value.slice(5, 7)))) return false
  const county = Number(value.slice(7, 9))
  if (county < 1 || county > 52) return false
  const total = weighted(value, [2, 7, 9, 1, 4, 6, 3, 5, 8, 2, 7, 9])
  return (total % 11 === 10 ? 1 : total % 11) === Number(value[12])
}

/** (YY)YYMMDD, a sign, a serial and a Luhn check digit on the ten digits. Coordination numbers add 60 to the day. */
function sePersonnummer(value: string) {
  const digits = digitsOf(value).slice(-10)
  const day = Number(digits.slice(4, 6))
  return isDate(2000, Number(digits.slice(2, 4)), day > 60 ? day - 60 : day) && luhn(digits)
}

/** DDMMYYY, the register, a serial and the check digit (weights 7 6 5 4 3 2 7 6 5 4 3 2, 11 minus the remainder). */
function siEmso(value: string) {
  const year = Number(value.slice(4, 7))
  if (!isDate(year < 800 ? 2000 + year : 1000 + year, Number(value.slice(2, 4)), Number(value.slice(0, 2)))) return false
  const rest = weighted(value, [7, 6, 5, 4, 3, 2, 7, 6, 5, 4, 3, 2]) % 11
  const check = rest === 0 ? 0 : 11 - rest
  return check !== 10 && check === Number(value[12])
}

// Verhoeff's dihedral group tables.
const D = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
  [1, 2, 3, 4, 0, 6, 7, 8, 9, 5],
  [2, 3, 4, 0, 1, 7, 8, 9, 5, 6],
  [3, 4, 0, 1, 2, 8, 9, 5, 6, 7],
  [4, 0, 1, 2, 3, 9, 5, 6, 7, 8],
  [5, 9, 8, 7, 6, 0, 4, 3, 2, 1],
  [6, 5, 9, 8, 7, 1, 0, 4, 3, 2],
  [7, 6, 5, 9, 8, 2, 1, 0, 4, 3],
  [8, 7, 6, 5, 9, 3, 2, 1, 0, 4],
  [9, 8, 7, 6, 5, 4, 3, 2, 1, 0],
]
const P = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
  [1, 5, 7, 6, 2, 8, 3, 0, 9, 4],
  [5, 8, 0, 3, 7, 9, 6, 1, 4, 2],
  [8, 9, 1, 6, 0, 4, 3, 5, 2, 7],
  [9, 4, 5, 3, 1, 2, 6, 8, 7, 0],
  [4, 2, 8, 6, 5, 7, 3, 9, 0, 1],
  [2, 7, 9, 3, 8, 0, 6, 4, 1, 5],
  [7, 0, 4, 6, 9, 1, 3, 2, 5, 8],
]

function verhoeff(digits: string) {
  const check = [...digits].reverse().reduce((c, char, index) => D[c]?.[P[index % 8]?.[Number(char)] ?? 0] ?? 0, 0)
  return check === 0
}
