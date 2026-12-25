# Week 4: Crash Analysis and Exploitability Assessment

> Use this only on systems you own or are explicitly authorised to test. If the scope or rules of engagement are unclear, ask before acting.

## Description
Week 4 exploit development curriculum. Crash triage and analysis methodology: WinDbg/GDB analysis, ASAN/MSAN output interpretation, exploitability assessment, register/stack trace reading, root cause identification. Use when analyzing crash dumps, assessing exploitability, or understanding fuzzer-generated crashes.

## Trigger Phrases
Use this skill when the conversation involves any of:
`crash analysis, crash triage, WinDbg, GDB, ASAN, MSAN, exploitability, stack trace, register dump, segfault, null deref, access violation, week 4`

## Instructions

When this skill is active:
1. Load and apply the full methodology below as your operational checklist
2. Follow steps in order unless the user specifies otherwise
3. For each technique, consider applicability to the current target/context
4. Track which checklist items have been completed
5. Suggest next steps based on findings

---

## Full Methodology

# Week 4: Crash Analysis and Exploitability Assessment

## Parts

This skill is split into 9 parts so that each fits in a model's context. Load only the part that covers what you need, with the skill tool (for example `offensive-crash-analysis-part-1`), or run `/offensive-crash-analysis-part-1`.

| Part | Covers |
| --- | --- |
| `offensive-crash-analysis-part-1` | Overview |
| `offensive-crash-analysis-part-2` | Day 1: Debugger Fundamentals and Crash Dump Analysis |
| `offensive-crash-analysis-part-3` | Day 1: Debugger Fundamentals and Crash Dump Analysis (continued); Crash: stack_overflow |
| `offensive-crash-analysis-part-4` | Day 2: AddressSanitizer and Memory Error Classification; Bug: heap_overflow.c; Day 3: Exploitability Assessment with Automated Tools; What crashed?; What register/memory was accessed?; Is that value attacker-controlled?; What mitigations are active? |
| `offensive-crash-analysis-part-5` | Initial classification; Exploitability Assessment; Summary; Unique Bug Classes (Clusters); Priority Crashes (EXPLOITABLE); Recommendations; Crash Signature; Primitive Classification; Attacker Control Assessment; Reachability Analysis; Active Mitigations; Reproduction; Recommended Priority; Raw Data |
| `offensive-crash-analysis-part-6` | Day 4: Reachability Analysis - Tracing Input to Crash; Reachability Analysis: HTTP Server Crash; Target Information; Input Source → Sink Path; Data Flow Evidence; Attack Surface Assessment; Proof of Concept; Verdict |
| `offensive-crash-analysis-part-7` | Day 5: Crash Deduplication and Corpus Minimization |
| `offensive-crash-analysis-part-8` | Day 6: Creating PoC Reproducers and Automation |
| `offensive-crash-analysis-part-9` | Capstone Project - The Crash Analysis Pipeline; Executive Summary; Methodology; Findings; Recommendations; Attachments |
