# include .harness/Makefile.inc
# Uses `sdd-stack` from the PATH; set SDD_STACK to an engine checkout to run it from there.
ifdef SDD_STACK
HARNESS := bun $(SDD_STACK)/src/cli.ts --project $(CURDIR)
else
HARNESS := sdd-stack --project $(CURDIR)
endif

harness-validate:  ; $(HARNESS) validate
harness-plan:      ; $(HARNESS) plan
harness-status:    ; $(HARNESS) status
harness-cost:      ; $(HARNESS) status --cost
harness-ui:        ; $(HARNESS) ui
harness-login:     ; $(HARNESS) preflight
harness-run: harness-login ; $(HARNESS) run --forever
harness-once: harness-login ; $(HARNESS) run --once
