---
on_request: true
---
Business rules run on Drools, through the `drools-quarkus` rule-unit extension. Use it for rules the business
changes and reads: eligibility, pricing, limits, validation tables. Structural invariants stay in the domain model.
1. Dependencies: `drools-quarkus-ruleunits` from the Drools BOM. No `KieContainer`, no `kmodule.xml`, no Kogito;
   the extension generates the rule units at build time, so a rule that does not compile fails the `compile` gate.
2. One rule unit per decision, in the slice's `rules` package: a class implementing `RuleUnitData` with typed
   `DataStore`/`DataStream` fields. Its DRL file has the same package and name and lives in
   `src/main/resources/<package path>/<slice>/rules/`.
3. Facts are immutable domain records or small records of the `rules` package. Rules never load data, call services
   or have side effects; they insert or modify result facts. The caller fetches what the rules need beforehand.
4. `application` asks through a port it defines (for example `DiscountPolicy.decide(order)`); the adapter in
   `infrastructure` fills the unit, fires it and maps the result. `domain` and `application` never import
   `org.drools` or `org.kie`.
5. Each rule has a name that states the business rule and a comment with the requirement id. No `salience` unless
   the order is the rule; no `eval`; no global mutable state.
6. A rule result is deterministic: no clock, random or environment inside rules. Pass "now" in as a fact.
7. Tests: one test per rule and per boundary value, firing the unit directly (plain JUnit with the generated
   `RuleUnitInstance`), plus a test that no two rules contradict each other on the same facts.
