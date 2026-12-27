---
argument-hint: "[area]"
---
# Red skills: command overview

> Use this only on systems you own or are explicitly authorised to test. If the scope or rules of engagement are unclear, ask before acting.

> Command: `/red [area]`, for example `/red web`. If no input follows, or it still reads as a placeholder, take the target from the conversation, or ask for it and its scope. Input: $ARGUMENTS

Show the user the overview below as it is. If an area was given as input, show only that area's tables. Do not run anything.

Commands are named `/red:<area>:<topic>`: type `/red:<area>:` to list one area. Long courses have one command per
chapter, `/red:<area>:<course>:<section>`. Arguments in `<>` are needed and those in `[]` are optional; the skill
asks for anything missing.

## Reconnaissance (`red:recon`)

| Command | Syntax | Covers |
| --- | --- | --- |
| `/red:recon:osint` | `<domain or organisation>` | OSINT recon: domains, emails, social, code leaks, Shodan |
| `/red:recon:osint-method` | `<subject> [goal]` | OSINT methodology: collection, correlation, reporting |

## Web applications (`red:web`)

| Command | Syntax | Covers |
| --- | --- | --- |
| `/red:web:sqli` | `<url> [parameter]` | SQL injection: error/blind/OOB, NoSQL, WAF bypass, sqlmap |
| `/red:web:xss` | `<url> [parameter]` | XSS: stored/reflected/DOM, CSP bypass, polyglots, impact |
| `/red:web:xxe` | `<url or endpoint>` | XXE: classic, blind/OOB, via uploads, XInclude, bypasses |
| `/red:web:ssrf` | `<url> [parameter]` | SSRF: blind/OOB, cloud metadata, filter bypass, escalation |
| `/red:web:ssti` | `<url> [parameter]` | Server-side template injection: engine fingerprint to RCE |
| `/red:web:rce` | `<url> [parameter]` | Remote code execution: command injection, SSTI, deserialization |
| `/red:web:idor` | `<url> [id-parameter]` | IDOR testing: ID enumeration, horizontal/vertical access |
| `/red:web:graphql` | `<graphql-endpoint>` | GraphQL attacks: introspection, batching, authz, injection |
| `/red:web:file-upload` | `<upload-url>` | File upload attacks: MIME/extension bypass, SVG, traversal |
| `/red:web:deserialization` | `<url> [language]` | Insecure deserialization: Java, PHP, .NET, Python gadgets |
| `/red:web:open-redirect` | `<url> [parameter]` | Open redirects: bypasses and chaining with OAuth/SSRF |
| `/red:web:param-pollution` | `<url> [parameter]` | HTTP parameter pollution and parser differences |
| `/red:web:race` | `<url> [action]` | Web race conditions: last-byte sync, double spend, limits |
| `/red:web:smuggling` | `<url>` | HTTP request smuggling: CL.TE, TE.CL, HTTP/2, cache |
| `/red:web:waf-bypass` | `<url> [payload-type]` | WAF bypass: encodings, obfuscation, chunking, per vendor |
| `/red:web:business-logic` | `<url> [workflow]` | Business logic flaws: workflows, prices, coupons, state |

## APIs (`red:api`)

| Command | Syntax | Covers |
| --- | --- | --- |
| `/red:api:security` | `<base-url> [spec-url]` | REST/gRPC/WebSocket API testing, OWASP API Top 10 |
| `/red:api:abuse` | `<base-url> [workflow]` | API business-logic abuse: call chaining, workflow manipulation |

## Authentication and tokens (`red:auth`)

| Command | Syntax | Covers |
| --- | --- | --- |
| `/red:auth:jwt` | `<token> [url]` | JWT attacks: alg confusion, weak secrets, kid/jku injection |
| `/red:auth:oauth` | `<authorize-url> [client-id]` | OAuth/OIDC attacks: redirect_uri bypass, state, PKCE, scopes |

## Network (`red:net`)

| Command | Syntax | Covers |
| --- | --- | --- |
| `/red:net:attacks` | `<interface or cidr>` | Network attacks: ARP/LLMNR poisoning, MITM, VLAN, IPv6 |

## Cryptography and TLS (`red:crypto`)

| Command | Syntax | Covers |
| --- | --- | --- |
| `/red:crypto:impl` | `<target> [scheme]` | Crypto implementation attacks: padding oracles, nonce reuse |
| `/red:crypto:tls` | `<host[:port]>` | TLS/SSL audits: downgrades, weak ciphers, cert validation |

## Active Directory (`red:ad`)

| Command | Syntax | Covers |
| --- | --- | --- |
| `/red:ad:attacks` | `<domain> [dc-ip] [user]` | Active Directory attacks: BloodHound, Kerberoasting, relay, ADCS |
| `/red:ad:netexec` | `<target or cidr> [protocol]` | NetExec (nxc) for SMB/LDAP/WinRM/MSSQL enumeration and abuse |

## Wi-Fi (`red:wifi`)

| Command | Syntax | Covers |
| --- | --- | --- |
| `/red:wifi:overview` | `[interface] [ssid]` | 802.11 attacks overview: PSK, PMKID, WPA3, Enterprise |
| `/red:wifi:recon` | `[interface]` | Wi-Fi recon: monitor mode, hidden SSIDs, fingerprinting |
| `/red:wifi:wpa2` | `<ssid or bssid> [interface]` | WPA2-PSK: handshake/PMKID capture and hashcat cracking |
| `/red:wifi:wpa3` | `<ssid or bssid> [interface]` | WPA3/SAE: transition downgrade, Dragonblood |
| `/red:wifi:wps` | `<bssid> [interface]` | WPS PIN attacks: Pixie Dust, reaver/bully, lockouts |
| `/red:wifi:enterprise` | `<ssid> [interface]` | WPA-Enterprise (802.1X/EAP): RADIUS evil twin, MSCHAPv2 |
| `/red:wifi:evil-twin` | `<ssid> [interface]` | Evil twin, KARMA/Mana rogue APs and captive portals |
| `/red:wifi:deauth` | `<bssid> [client-mac]` | 802.11 deauth/disassociation and PMF bypass |
| `/red:wifi:krack` | `<bssid> [client-mac]` | KRACK and FragAttacks against WPA2 clients |

## Bluetooth and radio (`red:radio`)

| Command | Syntax | Covers |
| --- | --- | --- |
| `/red:radio:ble` | `<device-mac or name>` | Bluetooth LE: GATT, pairing downgrade, MITM, sniffing |
| `/red:radio:bt-classic` | `<device-mac>` | Bluetooth Classic: SDP, L2CAP, KNOB, legacy PINs |
| `/red:radio:zigbee` | `[channel or device]` | Zigbee, Thread and Matter: sniffing, Touchlink, replay |
| `/red:radio:zwave` | `[home-id or region]` | Z-Wave: sniffing, S0 key flaw, S2, replay and injection |
| `/red:radio:lora` | `[frequency or device]` | LoRaWAN and sub-GHz: join attacks, replay, injection |

## IoT and mobile devices (`red:device`)

| Command | Syntax | Covers |
| --- | --- | --- |
| `/red:device:iot` | `<device or firmware-file>` | IoT/embedded: UART/JTAG, firmware extraction and analysis |
| `/red:device:mobile` | `<apk, ipa or package-id>` | Android/iOS app testing: Frida, pinning bypass, storage |

## Cloud and containers (`red:cloud`)

| Command | Syntax | Covers |
| --- | --- | --- |
| `/red:cloud:attacks` | `<aws|azure|gcp> [account or project]` | AWS/Azure/GCP attacks: credential harvest, enumeration, escalation |
| `/red:cloud:k8s` | `[context or namespace]` | Kubernetes attacks: SA tokens, RBAC abuse, cluster takeover |
| `/red:cloud:container-escape` | `[container or image]` | Container escapes: privileged mounts, docker.sock, capabilities |

## Supply chain and CI/CD (`red:supply`)

| Command | Syntax | Covers |
| --- | --- | --- |
| `/red:supply:chain` | `<repository or package>` | Software supply chain attacks: deps, build, distribution |
| `/red:supply:dep-confusion` | `<ecosystem> [package-prefix]` | Dependency confusion in npm, PyPI, NuGet, Maven |
| `/red:supply:cicd` | `<repository or pipeline-url>` | CI/CD pipeline attacks: Actions injection, runner abuse |
| `/red:supply:cicd-secrets` | `<platform> [project]` | Extracting secrets from CI/CD platforms and vaults |

## Initial access and social engineering (`red:access`)

| Command | Syntax | Covers |
| --- | --- | --- |
| `/red:access:initial` | `<organisation or domain>` | Initial access: phishing, exposed services, supply chain |
| `/red:access:phishing` | `<target-domain> [scenario]` | Phishing campaigns: GoPhish, domains, SPF/DKIM, payloads |
| `/red:access:social` | `<organisation> [pretext]` | Social engineering: pretexting, vishing, physical access |

## Post-exploitation (`red:post`)

| Command | Syntax | Covers |
| --- | --- | --- |
| `/red:post:privesc-linux` | `[host or shell context]` | Linux privesc: SUID, capabilities, sudo, kernel, cron |
| `/red:post:privesc-windows` | `[host or user context]` | Windows privesc: token impersonation, services, UAC |
| `/red:post:lateral` | `<from-host> [to-host or cidr]` | Lateral movement: pass-the-hash/ticket, relay, remote exec |
| `/red:post:persistence` | `<windows|linux> [host]` | Persistence on Windows and Linux: Run keys, tasks, WMI, cron |
| `/red:post:exfil` | `[channel] [data]` | Exfiltration: DNS/HTTPS/ICMP tunnels, cloud dead drops |
| `/red:post:anti-forensics` | `<windows|linux> [host]` | Anti-forensics: log clearing, timestomping, artifact removal |

## Red team operations (`red:ops`)

| Command | Syntax | Covers |
| --- | --- | --- |
| `/red:ops:redteam` | `<engagement or objective>` | Red team operations: scoping, C2 infrastructure, OPSEC |
| `/red:ops:c2` | `[framework]` | C2 frameworks: Cobalt Strike, Sliver, Mythic, tradecraft |
| `/red:ops:edr-evasion` | `[edr-product] [technique]` | EDR evasion: unhooking, syscalls, injection, AMSI/ETW |
| `/red:ops:keylogger` | `<windows|linux> [method]` | Keylogger architecture: hooks, ETW capture, user vs kernel |
| `/red:ops:quick-check` | `<target> [hours]` | Fast checklist for time-boxed assessments and quick wins |
| `/red:ops:report` | `[findings-file or engagement]` | Pentest and red team report writing and disclosure |

## AI and LLMs (`red:ai`)

| Command | Syntax | Covers |
| --- | --- | --- |
| `/red:ai:llm` | `<endpoint or app> [goal]` | AI/LLM testing: prompt injection, jailbreaks, model extraction |

## Exploit development and fuzzing (`red:exploit`)

| Command | Syntax | Covers |
| --- | --- | --- |
| `/red:exploit:basics` | `[binary or topic]` | Exploit basics: EIP/RIP control, ROP, ret2libc, ASLR/NX bypass |
| `/red:exploit:dev` | `<binary or crash> [goal]` | Exploit dev workflow: PoCs, pwntools/pwndbg, heap techniques |
| `/red:exploit:course` | `[topic]` | Exploit development course roadmap, syllabus and labs |
| `/red:exploit:mitigations` | `<binary> [mitigation]` | Mitigation catalog and bypasses: ASLR, NX, RELRO, CFI, seccomp |
| `/red:exploit:toctou` | `<target> [resource]` | TOCTOU races in binaries, kernel, filesystem, web, containers |
| `/red:exploit:shellcode` | `<arch> [goal]` | Shellcode: x86/x64 PIC, loaders, encoders, PE conversion |
| `/red:exploit:crash` | `<crash file or binary>` | Crash triage: WinDbg/GDB, ASAN output, exploitability, root cause |
| `/red:exploit:fuzzing` | `<binary or library>` | Fuzzing: fuzzer choice, harnesses, corpus, coverage, triage |
| `/red:exploit:fuzzing-course` | `[topic]` | Fuzzing course: corpus, AFL++/libFuzzer, triage, dedup |
| `/red:exploit:bug-hunting` | `<source path or binary>` | Bug hunting: code review, taint analysis, dangerous functions |
| `/red:exploit:vuln-classes` | `[class]` | Vulnerability classes: overflows, UAF, format strings, CVEs |

### Course sections (syntax `[question or task]`)

| Command | Covers |
| --- | --- |
| `/red:exploit:basics:stack` | Day 1: Environment Setup and Stack Overflow Fundamentals: Setting Up the Lab Environment; GDB Enhancement Options; pwntools Essentials; Understanding the Stack (AMD64); First Vulnerable Program;… |
| `/red:exploit:basics:rop` | Day 2: Return-to-libc and Introduction to ROP: Non-Executable Stack (NX/DEP); Return-to-libc Technique; The Canonical Exploit Pattern: Leak → Compute → Exploit; Required Lab: Libc Leak via ROP… |
| `/red:exploit:basics:heap` | Day 3: Heap Exploitation Fundamentals: Heap vs Stack; Heap Allocator Basics (glibc malloc); Heap Overflow Vulnerability; Exploiting Function Pointer Overwrite; Heap Metadata Corruption; glibc 2.35+ /… |
| `/red:exploit:basics:heap-modern` | Day 4: Heap Exploitation Part 2 – Modern Techniques: Use-After-Free Exploitation (Foundation); Tcache House of Spirit (glibc 2.41); Tcache Metadata Poisoning (Direct Metadata Control); Tcache… |
| `/red:exploit:basics:format-string` | Day 5: Format String Vulnerabilities: Understanding Format Strings; Format String Basics; Information Disclosure; Arbitrary Memory Read (AMD64); The 64-bit Null Byte Problem (Manual Payload… |
| `/red:exploit:basics:logic` | Day 6: Logic Bugs and Modern Exploit Primitives: Why Logic Bugs Matter; Race Condition Exploitation; Type Confusion Exploitation; C++ Virtual Function Exploitation (Vtable Smashing); Use-After-Free… |
| `/red:exploit:basics:integer` | Day 7: Integer Overflows and Putting It All Together: Understanding Integer Overflows; Vulnerable Pattern: Size Calculation; Real-World Example: CVE-2023-4863 (libwebp); Detecting Integer Overflows;… |
| `/red:exploit:basics:capstone` | Capstone Project - The Exploitation Gauntlet: The Challenge: VulnServer v1.0 (AMD64); Capstone Checklist; Bridging to Windows (Week 6 Preparation); Techniques Covered This Week; Looking Ahead to Week… |
| `/red:exploit:crash:debugger:basics` | Day 1: Debugger Fundamentals and Crash Dump Analysis (basics): Reproduction Fidelity; Installing WinDbg and Symbol Support; Linux Crash Dump Generation and Pwndbg Setup; Building a Vulnerable Test… |
| `/red:exploit:crash:debugger:advanced` | Day 1: Debugger Fundamentals and Crash Dump Analysis (advanced): Time Travel Debugging (TTD); Black-Box Crash Analysis; Lab: Root Cause ≠ Crash Site; Lab: PageHeap/AppVerifier for Windows |
| `/red:exploit:crash:asan` | Day 2: AddressSanitizer and Memory Error Classification: Understanding AddressSanitizer; Comparing ASAN with Traditional Debugging; When ASAN Changes Behavior; Other Sanitizers; Lab: Race Condition… |
| `/red:exploit:crash:exploitability` | Day 3: Exploitability Assessment with Automated Tools: Quick Triage Checklist; Interactive Analysis and Mitigation Checks; Enhanced GDB with Pwndbg; CASR - Modern Crash Analyzer; Timeouts and Hangs… |
| `/red:exploit:crash:reachability` | Day 4: Reachability Analysis - Tracing Input to Crash: Understanding Reachability Analysis; Coverage-Guided Reachability (DynamoRIO); Intel Processor Trace (PT); Frida-Based Tracing (Alternative for… |
| `/red:exploit:crash:dedup` | Day 5: Crash Deduplication and Corpus Minimization: Lab Setup: Building AFL-Instrumented Binary; Why Deduplication and Minimization Matter; Crash Deduplication Strategies; Differential Crash… |
| `/red:exploit:crash:poc` | Day 6: Creating PoC Reproducers and Automation: Why Reliable PoCs Matter; Building PoCs with Python; PoC Example: Stack Buffer Overflow; Automated Crash-to-PoC Pipeline; PoC Development for Network… |
| `/red:exploit:crash:capstone` | Capstone Project - The Crash Analysis Pipeline: Capstone Scenario; Lab Setup for Capstone; Execution Steps; Capstone Checklist; Expected Deliverables; Bonus Challenge: Network Target Analysis;… |

## Windows internals courses (`red:win`)

| Command | Syntax | Covers |
| --- | --- | --- |
| `/red:win:boundaries` | `[boundary or technique]` | Windows security boundaries and attack surface (index of sections) |
| `/red:win:mitigations` | `[mitigation]` | Windows mitigations and bypasses: CFG, CET, ACG (index of sections) |

### Course sections (syntax `[question or task]`)

| Command | Covers |
| --- | --- |
| `/red:win:boundaries:recon` | Day 1: Offensive Reconnaissance & Mitigation Fingerprinting: Target Mitigation Landscape; Mitigation Scanner; Linux Mitigation Fingerprinting; Mark of the Web (MOTW) |
| `/red:win:boundaries:amsi:windows` | Day 2: AMSI Bypass and Script-Based Attack Techniques (windows): AMSI Architecture (Attack Perspective); 1. Multi-Stage Bypass; 2. Native Code with Indirect Syscalls; 3. Compiled C# Assemblies… |
| `/red:win:boundaries:amsi:linux` | Day 2: AMSI Bypass and Script-Based Attack Techniques (linux): Linux Security Bypass: seccomp and eBPF LSM Evasion |
| `/red:win:boundaries:ppl` | Day 3: PPL Bypass and Protected Process Exploitation: Lab Setup: Two Approaches to PPL Bypass; PPL Architecture; PPL Check Tool; Method 1: BdApiUtil64.sys (Baidu); Method 2: EPROCESS Patching… |
| `/red:win:boundaries:sandbox` | Day 4: Sandbox, Integrity Level, and AppContainer: Windows Integrity Levels Deep Dive; Integrity Level Enumeration; AppContainer Analysis; Comparison: Integrity Levels vs AppContainer; Token… |
| `/red:win:boundaries:wdac` | Day 5: WDAC and Attack Surface Reduction (ASR) Bypass: WDAC Architecture and Enforcement; WDAC Bypass; Constrained Language Mode (CLM) Bypass |
| `/red:win:boundaries:etw:bypass` | Day 6: ETW Manipulation and Telemetry Blinding (bypass): ETW Architecture Deep Dive; ETW Bypass |
| `/red:win:boundaries:etw:driver-ioctl` | Day 6: ETW Manipulation and Telemetry Blinding (driver-ioctl): Driver IOCTL Lab - Kernel Communication Fundamentals |
| `/red:win:boundaries:capstone` | Day 7: Full Chain Capstone - Breaking All Windows Security Boundaries: The Full Chain: Days 1–6 in Sequence; Capstone Assignment; Week 7 -> Week 8 Bridge; Capstone Project |
| `/red:win:boundaries:redirection-guard` | Appendix A: Redirection Guard: Detecting Redirection Guard Status; Testing Redirection Guard |
| `/red:win:boundaries:app-isolation` | Appendix B: Win32 App Isolation: Detecting Win32 App Isolation |
| `/red:win:mitigations:dep-aslr` | Day 1: DEP and ASLR Fundamentals: Lab Directory Structure; Transitioning from Linux to Windows Debugging; Standardized Vulnerable Targets; Graduated Mitigation Introduction; Graduated Exercise… |
| `/red:win:mitigations:stack:cookies` | Day 2: Stack Protection Mechanisms (cookies): Stack Cookies (/GS); Stack Cookie Bypass Techniques |
| `/red:win:mitigations:stack:exploitation` | Day 2: Stack Protection Mechanisms (exploitation): x64 Exception Handling Deep Dive; Intel CET Shadow Stack; Exploitation Scenarios |
| `/red:win:mitigations:cfi` | Day 3: Control Flow Integrity (CFG, CET, XFG): Control Flow Guard (CFG); CFG Protection Scope: What It Blocks vs. What It Doesn't; Intel Control-Flow Enforcement Technology (CET); Kernel Shadow… |
| `/red:win:mitigations:heap` | Day 4: Heap Protections and Memory Integrity: Kernel Pool Hardening; Windows Heap Evolution; Testing Heap Protections; Segment Heap; MemGC (Memory Garbage Collector); Arbitrary Code Guard (ACG); Code… |
| `/red:win:mitigations:vbs:internals` | Day 5: Virtualization-Based Security (VBS) and HVCI (internals): Virtualization-Based Security (VBS); Hypervisor-Protected Code Integrity (HVCI); Credential Guard; Kernel Data Protection (KDP); VBS… |
| `/red:win:mitigations:vbs:lab` | Day 5: Virtualization-Based Security (VBS) and HVCI (lab):  |
| `/red:win:mitigations:testing` | Day 6: Comprehensive Mitigation Testing and Validation: Mitigation Audit; ProcessMitigation PowerShell Module; Scenario: The Legacy App Exception; Binary Analysis; Windows 11 24H2 Security Baseline;… |
| `/red:win:mitigations:capstone` | Day 7: Capstone Project - The Hardening Campaign: The Challenge: SecureServer v1.0; Capstone Checklist |
| `/red:win:mitigations:clfs` | Appendix A: CLFS Deep Dive: Why CLFS Matters for Vulnerability Researchers; CLFS Architecture; CVE-2025-29824: CLFS Use-After-Free (Ransomware Favorite); CLFS Exploitation Primitive: From UAF to… |
| `/red:win:mitigations:other` | Appendix C: Some Other Mitigations: Administrator Protection (Windows 11 24H2+); Personal Data Encryption (PDE); Enhanced Sign-in Security (ESS); Passkeys (FIDO2 Passwordless Authentication);… |
