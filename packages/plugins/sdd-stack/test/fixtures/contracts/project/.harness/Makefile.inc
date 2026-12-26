# include .harness/Makefile.inc
# Uses `harness` from the PATH (pip install -e <gen-harness>); set GEN_HARNESS to a checkout to run it from there.
ifdef GEN_HARNESS
HARNESS := python3 $(GEN_HARNESS)/bin/harness --project $(CURDIR)
else
HARNESS := harness --project $(CURDIR)
endif

harness-validate:  ; $(HARNESS) validate
harness-plan:      ; $(HARNESS) plan
harness-status:    ; $(HARNESS) status
harness-cost:      ; $(HARNESS) status --cost
harness-ui:        ; $(HARNESS) ui
harness-login:     ; $(HARNESS) login
harness-run: harness-login ; $(HARNESS) run --forever
harness-once: harness-login ; $(HARNESS) run --once
