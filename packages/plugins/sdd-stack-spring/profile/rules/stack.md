---
kinds: [scaffold]
paths: ["app/pom.xml"]
on_request: true
---
The stack is one set of versions. The `stack` gate checks every point below.
1. One Spring Boot: `org.springframework.boot:spring-boot-dependencies` is imported once in `dependencyManagement`,
   its version is the property `spring-boot.version`, and `spring-boot-maven-plugin` uses the same property. No
   dependency that the BOM manages states a version. No `spring-boot-starter-parent`: the BOM import is the one place.
2. A set that was current on 2026-12-06: Spring Boot 4.2.0 (Spring Framework 7.1), Java 25. Move Spring Boot as a
   whole; never pin a Spring Framework, Spring Security or Spring Data version of your own.
3. Keycloak in the application is Spring Security's OAuth2 resource server
   (`spring-boot-starter-oauth2-resource-server`) and, for managing users, Keycloak's admin REST API through a REST
   client. Keycloak's own Spring adapters are not part of this stack. The Keycloak server is a separate deployable,
   pinned by image tag in `deploy/`.
4. Not part of this stack, and never declared as a dependency, parent, plugin or build extension: Quarkus, another
   application server or Jakarta EE runtime (WildFly, Payara, TomEE, Open Liberty, Helidon, Micronaut), a second JSON,
   HTTP, logging or persistence library next to the one Spring Boot provides, Testcontainers and Spring Boot's Docker
   Compose support (tests use the services of the environment). When Spring Boot has a starter for something, use it.
