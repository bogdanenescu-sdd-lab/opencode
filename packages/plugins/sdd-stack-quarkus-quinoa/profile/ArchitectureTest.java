package @@package@@;

import static com.tngtech.archunit.base.DescribedPredicate.alwaysTrue;
import static com.tngtech.archunit.core.domain.JavaClass.Predicates.resideInAPackage;
import static com.tngtech.archunit.lang.syntax.ArchRuleDefinition.noClasses;
import static com.tngtech.archunit.library.dependencies.SlicesRuleDefinition.slices;

import com.tngtech.archunit.core.importer.ImportOption;
import com.tngtech.archunit.junit.AnalyzeClasses;
import com.tngtech.archunit.junit.ArchTest;
import com.tngtech.archunit.lang.ArchRule;

/**
 * The architecture of this project as executable rules. Installed by the scaffold task and locked afterwards:
 * when a rule fails, the code is wrong, not the rule.
 */
@AnalyzeClasses(packages = "@@package@@", importOptions = ImportOption.DoNotIncludeTests.class)
class ArchitectureTest {

  private static final String SLICES = "@@package@@.(*)..";
  private static final String SHARED = "@@package@@.shared..";

  @ArchTest
  static final ArchRule slicesDoNotDependOnEachOther =
      slices()
          .matching(SLICES)
          .should()
          .notDependOnEachOther()
          .ignoreDependency(alwaysTrue(), resideInAPackage(SHARED))
          .allowEmptyShould(true);

  @ArchTest
  static final ArchRule slicesAreFreeOfCycles =
      slices().matching(SLICES).should().beFreeOfCycles().allowEmptyShould(true);

  @ArchTest
  static final ArchRule sharedDependsOnNoSlice =
      noClasses()
          .that()
          .resideInAPackage(SHARED)
          .should()
          .dependOnClassesThat(
              resideInAPackage("@@package@@..").and(com.tngtech.archunit.base.DescribedPredicate.not(resideInAPackage(SHARED))))
          .allowEmptyShould(true);

  @ArchTest
  static final ArchRule domainIsFreeOfFrameworks =
      noClasses()
          .that()
          .resideInAPackage("..domain..")
          .should()
          .dependOnClassesThat()
          .resideInAnyPackage(
              "jakarta..", "javax.persistence..", "io.quarkus..", "org.hibernate..", "io.vertx..", "org.jboss..")
          .allowEmptyShould(true);

  @ArchTest
  static final ArchRule domainDependsOnNothingOutside =
      noClasses()
          .that()
          .resideInAPackage("..domain..")
          .should()
          .dependOnClassesThat()
          .resideInAnyPackage("..application..", "..infrastructure..", "..api..", "..rules..")
          .allowEmptyShould(true);

  @ArchTest
  static final ArchRule processEngineStaysBehindPorts =
      noClasses()
          .that()
          .resideOutsideOfPackages("..infrastructure..", SHARED)
          .should()
          .dependOnClassesThat()
          .resideInAPackage("org.flowable..")
          .allowEmptyShould(true);

  @ArchTest
  static final ArchRule ruleEngineStaysBehindPorts =
      noClasses()
          .that()
          .resideOutsideOfPackages("..infrastructure..", "..rules..")
          .should()
          .dependOnClassesThat()
          .resideInAnyPackage("org.drools..", "org.kie..")
          .allowEmptyShould(true);

  @ArchTest
  static final ArchRule rulesKnowOnlyTheDomain =
      noClasses()
          .that()
          .resideInAPackage("..rules..")
          .should()
          .dependOnClassesThat()
          .resideInAnyPackage("..application..", "..infrastructure..", "..api..", "jakarta..", "io.quarkus..", "org.flowable..")
          .allowEmptyShould(true);

  @ArchTest
  static final ArchRule identityProviderStaysAtTheEdge =
      noClasses()
          .that()
          .resideOutsideOfPackages("..infrastructure..", "..api..", SHARED)
          .should()
          .dependOnClassesThat()
          .resideInAnyPackage("org.keycloak..", "io.quarkus.oidc..", "io.quarkus.security..", "org.eclipse.microprofile.jwt..")
          .allowEmptyShould(true);

  @ArchTest
  static final ArchRule applicationDoesNotKnowAdapters =
      noClasses()
          .that()
          .resideInAPackage("..application..")
          .should()
          .dependOnClassesThat()
          .resideInAnyPackage("..infrastructure..", "..api..")
          .allowEmptyShould(true);

  @ArchTest
  static final ArchRule adaptersDoNotKnowEachOther =
      noClasses()
          .that()
          .resideInAPackage("..api..")
          .should()
          .dependOnClassesThat()
          .resideInAPackage("..infrastructure..")
          .allowEmptyShould(true);

  @ArchTest
  static final ArchRule persistenceStaysInInfrastructure =
      noClasses()
          .that()
          .resideOutsideOfPackage("..infrastructure..")
          .should()
          .dependOnClassesThat()
          .resideInAnyPackage("jakarta.persistence..", "io.quarkus.hibernate.orm..", "org.hibernate..")
          .allowEmptyShould(true);
}
