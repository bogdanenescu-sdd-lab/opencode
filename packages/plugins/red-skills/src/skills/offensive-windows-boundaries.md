# Week 7: Defeating Windows Security Boundaries

> Use this only on systems you own or are explicitly authorised to test. If the scope or rules of engagement are unclear, ask before acting.

## Description
Windows security boundary taxonomy and attack surface enumeration: kernel/user boundary, sandbox boundaries (LPAC, AppContainer), COM/RPC boundaries, hypervisor boundary, trust level transitions. Use when planning privilege escalation paths, sandbox escapes, or understanding Windows security architecture.

## Trigger Phrases
Use this skill when the conversation involves any of:
`Windows boundaries, security boundary, kernel user boundary, sandbox escape, AppContainer, LPAC, COM boundary, RPC boundary, hypervisor, Hyper-V, privilege escalation, trust level`

## Instructions

When this skill is active:
1. Load and apply the full methodology below as your operational checklist
2. Follow steps in order unless the user specifies otherwise
3. For each technique, consider applicability to the current target/context
4. Track which checklist items have been completed
5. Suggest next steps based on findings

---

## Full Methodology

# Week 7: Defeating Windows Security Boundaries

## Overview

_created by AnotherOne from @Pwn3rzs Telegram channel_.

Week 6 taught you how mitigations work defensively.
You'll learn to bypass the OS security _policies and features_ that prevent your code from running, your processes from accessing protected resources, and your actions from being logged.
This is distinct from Week 8, which teaches you how to bypass _exploit mitigations_ (DEP, ASLR, CFG) once your code is already running.

> **Week 7 vs Week 8 - The Key Distinction**:
>
> - **Week 7** answers: _"Can my code execute at all?"_ - bypass AMSI, WDAC, ASR, AppContainers, integrity levels, PPL, ETW telemetry
> - **Week 8** answers: _"Can my exploit succeed?"_ - bypass DEP, ASLR, stack cookies, CFG/XFG, heap safe-unlinking

**This Week's Focus**:

- Offensive reconnaissance and mitigation fingerprinting
- AMSI bypass and script-based attack techniques
- Protected Process Light (PPL) exploitation
- Sandbox, integrity level, and AppContainer bypass
- WDAC and Attack Surface Reduction (ASR) bypass
- ETW manipulation and telemetry blinding
- Kernel driver interaction fundamentals (preparation for Week 11)

**Prerequisites**:

- Completed Week 6: Understanding Modern Windows Mitigations
- Week 5: Basic exploitation techniques (stack overflow, ROP, heap)
- Familiarity with WinDbg, x64dbg, and IDA/Ghidra
- C/C++, Python, and assembly knowledge

### Week 7 Deliverables

By the end of this week, you should have completed:

- [ ] **Recon Tool**: Built a mitigation fingerprinting tool
- [ ] **AMSI Bypass**: Implemented working AMSI bypass techniques
- [ ] **PPL Research**: Documented PPL bypass vectors
- [ ] **Sandbox Escape**: Bypassed AppContainer or integrity level restrictions
- [ ] **WDAC/ASR Bypass**: Demonstrated at least one WDAC and one ASR bypass
- [ ] **ETW Blinding**: Implemented ETW provider patching to suppress telemetry
- [ ] **Driver IOCTL Lab**: Loaded a test driver, sent an IOCTL, set a kernel breakpoint (Week 11 prep)

## Parts

This skill is split into 12 parts so that each fits in a model's context. Load only the part that covers what you need, with the skill tool (for example `offensive-windows-boundaries-part-1`), or run `/offensive-windows-boundaries-part-1`.

| Part | Covers |
| --- | --- |
| `offensive-windows-boundaries-part-1` | Day 1: Offensive Reconnaissance & Mitigation Fingerprinting |
| `offensive-windows-boundaries-part-2` | Day 1: Offensive Reconnaissance & Mitigation Fingerprinting (continued); Day 2: AMSI Bypass and Script-Based Attack Techniques |
| `offensive-windows-boundaries-part-3` | Day 2: AMSI Bypass and Script-Based Attack Techniques (continued) |
| `offensive-windows-boundaries-part-4` | Day 3: PPL Bypass and Protected Process Exploitation |
| `offensive-windows-boundaries-part-5` | Day 3: PPL Bypass and Protected Process Exploitation (continued) |
| `offensive-windows-boundaries-part-6` | Day 4: Sandbox, Integrity Level, and AppContainer |
| `offensive-windows-boundaries-part-7` | Day 4: Sandbox, Integrity Level, and AppContainer (continued); Day 5: WDAC and Attack Surface Reduction (ASR) Bypass |
| `offensive-windows-boundaries-part-8` | Day 5: WDAC and Attack Surface Reduction (ASR) Bypass (continued); Day 6: ETW Manipulation and Telemetry Blinding |
| `offensive-windows-boundaries-part-9` | Day 6: ETW Manipulation and Telemetry Blinding (continued) |
| `offensive-windows-boundaries-part-10` | Day 6: ETW Manipulation and Telemetry Blinding (continued); Day 7: Full Chain Capstone - Breaking All Windows Security Boundaries |
| `offensive-windows-boundaries-part-11` | Appendix A: Redirection Guard |
| `offensive-windows-boundaries-part-12` | Appendix B: Win32 App Isolation; Week 7 Summary |
