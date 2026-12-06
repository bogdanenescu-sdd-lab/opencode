---
paths: ["app/src/main/resources/processes/**"]
on_request: true
---
Business processes run on Flowable, embedded in the application. Use it when the requirement is a long-running flow
with waiting, human tasks, timers or compensation; a calculation or a single request is plain code.
1. Flowable has no Quarkus extension. The engine is created once, in `shared`, by a CDI producer: a
   `JtaProcessEngineConfiguration` given the Quarkus datasource (Agroal) and the Quarkus transaction manager, with
   the async executor on and the history level stated on purpose. Nothing else creates an engine.
2. The engine joins the caller's JTA transaction: starting a process or completing a task and the slice's own
   database change commit or roll back together. Never open your own transaction around engine calls.
3. Flowable creates and upgrades its own tables (`ACT_*`, `FLW_*`); Flyway never touches them and no application
   code reads them with SQL. Use the engine's services (`RuntimeService`, `TaskService`, `HistoryService`).
4. A process definition lives in `src/main/resources/processes/<slice>/<name>.bpmn20.xml`, its process id is
   `<slice>-<name>`, and it is deployed at start-up by the producer. A changed definition is a new version; running
   instances keep theirs.
5. A service task calls an injected bean: `flowable:delegateExpression="${beanName}"`, a `@Named`
   `@ApplicationScoped` `JavaDelegate` in the slice's `infrastructure` package. The delegate only translates: it
   reads variables, calls one use case in `application`, writes variables. No business logic in delegates, scripts
   or expressions. A definition runs nothing but injected beans: no `flowable:class`, no script task, no built-in
   shell, http or mail task, no free expression on a task, and listeners also use `delegateExpression`. (gate)
6. `application` starts and signals processes through a port it defines (for example `OrderFulfilment.start(id)`);
   the adapter in `infrastructure` talks to Flowable. `domain` and `application` never import `org.flowable`.
7. Process variables are few, small and typed: ids and decisions, never entities or personal data. The business
   key of an instance is the id of the aggregate it works on.
8. A delegate is idempotent (the engine retries failed jobs) and throws a `BpmnError` only for errors the model
   catches. Human tasks name candidate groups that are Keycloak roles, not users.
9. Decisions inside a process are a business rule task or a delegate that asks the rule port; conditions on flows
   only compare variables.
10. Tests: a plain test deploys the definition to an in-memory engine with fake delegates and walks every path
    (each gateway branch, each boundary event). One `@QuarkusTest` proves the wiring and the shared transaction.
