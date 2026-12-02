# Data protection

Masks personal data in every request before it reaches the model: emails, phone numbers, IBANs, card numbers, public IP addresses and national IDs. The model sees placeholders such as `[EMAIL_1]`, while your session keeps what was typed. It is part of this fork's [EU compliance](../../../compliance/README.md) controls, for data minimisation under GDPR Articles 5(1)(c) and 25.

It does nothing until an administrator installs its settings.

## Turning it on

An administrator puts `data-protection.jsonc` next to OpenCode's system configuration, where the [EU profile](../../../compliance/eu-profile.jsonc) is installed:

| System  | Path                                                          |
| ------- | ------------------------------------------------------------- |
| macOS   | `/Library/Application Support/opencode/data-protection.jsonc` |
| Linux   | `/etc/opencode/data-protection.jsonc`                         |
| Windows | `%ProgramData%\opencode\data-protection.jsonc`                |

`install-sdd.sh --eu-profile` and `install-sdd.ps1 -EuProfile` install the [settings this fork ships](../../../compliance/data-protection.jsonc), which mask everything:

```jsonc
{
  "pii": {
    // mask, warn or off.
    "mode": "mask",
    // Default: all of them.
    "detectors": ["email", "phone", "iban", "card", "ip", "national-id"],
  },
}
```

- **`mask`** replaces what is found with placeholders. The same value gets the same placeholder throughout a request, so the model can still tell two people apart: `[EMAIL_1] wrote to [EMAIL_2], cc [EMAIL_1]`.
- **`warn`** sends requests unchanged and logs how much was found, by kind: `2 email, 1 iban`. Values are never logged.
- **`off`** does nothing.

A file that cannot be read as settings still turns masking on for every kind, and the server log says what was wrong: masking too much is the safer mistake.

To try it before deploying the system copy, name a settings file in `OPENCODE_DATA_PROTECTION`.

## What it finds

Each detector checks what its pattern matches before calling it personal data, so code, version numbers and timestamps are left alone:

| Kind          | Placeholder       | Found when                                                                                                                                         |
| ------------- | ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `email`       | `[EMAIL_n]`       | It looks like an address with a domain.                                                                                                            |
| `phone`       | `[PHONE_n]`       | It is an international number starting with `+`, with 8 to 15 digits. Bare runs of digits, more often IDs and counts in code, are left alone.      |
| `iban`        | `[IBAN_n]`        | It passes the IBAN check (mod 97), with or without spaces.                                                                                         |
| `card`        | `[CARD_n]`        | It has 13 to 19 digits, starts as card networks do, and passes the Luhn check. Millisecond timestamps are left alone.                              |
| `ip`          | `[IP_n]`          | It is a public IPv4 address. Private, loopback, link-local, VPN (100.64/10), documentation and special ranges are left alone. IPv6 is not checked. |
| `national-id` | `[NATIONAL_ID_n]` | It is a Romanian CNP with a real birth date, a county code and a valid check digit.                                                                |

Detection works on patterns. It finds structured data like the above, not names, addresses or free-text descriptions of people. Pair it with your organisation's rules on what may be pasted into an AI tool.

## What is masked

Every request to a model:

- conversation turns;
- compaction summaries;
- session titles;
- the requests other features make.

Every string in a request is masked: system instructions, your messages, the model's earlier answers and reasoning, tool calls and tool results. The only exceptions are fields that identify rather than hold content: IDs, tool names, types, and media and encrypted data. Changing those would break the request.

The session stored on your machine keeps the original text, so you can still work with it. Only what the provider receives is masked. The server log notes each masked request with counts by kind.

Images and files sent as media are not inspected.

## Turn it off

Set `"mode": "off"`, remove the settings file, or add `"-opencode.data-protection"` to `plugins` in the system configuration.
