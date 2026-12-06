---
kinds: [scaffold]
paths: ["app/pom.xml"]
on_request: true
---
The stack is one set of versions. The `stack` gate checks every point below.
1. One Quarkus: `io.quarkus.platform:quarkus-bom` is imported once, its version is the property
   `quarkus.platform.version`, and `quarkus-maven-plugin` uses the same property. No Quarkus dependency states a
   version.
2. Every other family has one BOM and one version property, imported after the Quarkus BOM: Drools
   (`org.drools:drools-bom`, `drools.version`) and Flowable (`org.flowable:flowable-bom`, `flowable.version`). No
   dependency of these families states its own version.
3. Take the Drools release that was built for the Quarkus release line in use. If the `stack` gate reports that a
   library was built for another Quarkus version, change the library's version, never add a second Quarkus.
   A set that resolves coherently (checked against Maven Central on 2026-11-14): Quarkus platform 3.27.2,
   Drools 10.2.0 (the first release with `drools-quarkus-ruleunits`), Flowable 7.1.0. Move all of them together.
4. Keycloak in the application is only what the Quarkus BOM provides: `quarkus-oidc`,
   `quarkus-keycloak-authorization`, `quarkus-keycloak-admin-rest-client`. The Keycloak server is a separate
   deployable, pinned by image tag in `deploy/`; it is not a dependency of the application.
5. Not part of this stack, and never declared as a dependency, parent, plugin or build extension: Spring Boot,
   Spring starters (including Flowable's and Keycloak's), the Spring context, Kogito, a second JSON, HTTP, logging
   or persistence library next to the one Quarkus provides. Spring Boot and Spring Cloud may not arrive through
   another library either: exclude them or pick a library made for Quarkus. The Flowable engine brings
   `spring-core` and `spring-beans` with it as plain libraries; that is expected, do not add to them. When Quarkus
   has an extension for something, use the extension.
6. JVM mode only: the embedded process engine is not built for native images.
