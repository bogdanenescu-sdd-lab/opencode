package @@package@@;

import static com.tngtech.archunit.base.DescribedPredicate.alwaysTrue;
import static com.tngtech.archunit.core.domain.JavaClass.Predicates.resideInAPackage;
import static com.tngtech.archunit.lang.syntax.ArchRuleDefinition.classes;
import static com.tngtech.archunit.lang.syntax.ArchRuleDefinition.noClasses;
import static com.tngtech.archunit.lang.syntax.ArchRuleDefinition.noMethods;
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
          .resideInAnyPackage("org.springframework..", "jakarta..", "javax.persistence..", "org.hibernate..")
          .allowEmptyShould(true);

  @ArchTest
  static final ArchRule domainDependsOnNothingOutside =
      noClasses()
          .that()
          .resideInAPackage("..domain..")
          .should()
          .dependOnClassesThat()
          .resideInAnyPackage("..application..", "..infrastructure..", "..api..")
          .allowEmptyShould(true);

  @ArchTest
  static final ArchRule applicationKnowsNoWebOrPersistence =
      noClasses()
          .that()
          .resideInAPackage("..application..")
          .should()
          .dependOnClassesThat()
          .resideInAnyPackage(
              "org.springframework.web..", "org.springframework.http..", "org.springframework.data..",
              "org.springframework.jdbc..", "org.springframework.security..", "jakarta.persistence..", "jakarta.servlet..")
          .allowEmptyShould(true);

  @ArchTest
  static final ArchRule identityProviderStaysAtTheEdge =
      noClasses()
          .that()
          .resideOutsideOfPackages("..infrastructure..", "..api..", SHARED)
          .should()
          .dependOnClassesThat()
          .resideInAnyPackage("org.keycloak..", "org.springframework.security..")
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
          .resideInAnyPackage("jakarta.persistence..", "org.hibernate..", "org.springframework.data..", "org.springframework.jdbc..")
          .allowEmptyShould(true);

  @ArchTest
  static final ArchRule controllersLiveInApi =
      classes()
          .that()
          .areAnnotatedWith("org.springframework.web.bind.annotation.RestController")
          .or()
          .areAnnotatedWith("org.springframework.stereotype.Controller")
          .should()
          .resideInAPackage("..api..")
          .allowEmptyShould(true);

  @ArchTest
  static final ArchRule transactionsStartInApplication =
      noClasses()
          .that()
          .resideOutsideOfPackage("..application..")
          .should()
          .beAnnotatedWith("org.springframework.transaction.annotation.Transactional")
          .allowEmptyShould(true);

  @ArchTest
  static final ArchRule transactionalMethodsLiveInApplication =
      noMethods()
          .that()
          .areDeclaredInClassesThat()
          .resideOutsideOfPackage("..application..")
          .should()
          .beAnnotatedWith("org.springframework.transaction.annotation.Transactional")
          .allowEmptyShould(true);
}
