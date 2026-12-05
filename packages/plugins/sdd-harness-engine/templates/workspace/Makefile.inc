# include .harness/Makefile.inc
# Uses `sdd-harness` from the PATH; set SDD_HARNESS to an engine checkout to run it from there.
ifdef SDD_HARNESS
HARNESS := bun $(SDD_HARNESS)/src/cli.ts --project $(CURDIR)
else
HARNESS := sdd-harness --project $(CURDIR)
endif

harness-validate:  ; $(HARNESS) validate
harness-plan:      ; $(HARNESS) plan
harness-status:    ; $(HARNESS) status
harness-cost:      ; $(HARNESS) status --cost
harness-ui:        ; $(HARNESS) ui
harness-login:     ; $(HARNESS) preflight
harness-run: harness-login ; $(HARNESS) run --forever
harness-once: harness-login ; $(HARNESS) run --once
