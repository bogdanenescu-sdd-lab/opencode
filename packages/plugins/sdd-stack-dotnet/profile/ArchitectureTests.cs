using Xunit;
using NetArchTest.Rules;
namespace @@package@@.Tests;

/// The architecture of this project as executable rules. Installed by the scaffold task and locked afterwards:
/// when a rule fails, the code is wrong, not the rule.
public class ArchitectureTests
{
    private const string Root = "@@package@@";
    private const string Features = Root + ".Features";
    private const string Shared = Root + ".Shared";
    private static readonly System.Reflection.Assembly App = typeof(Program).Assembly;

    private static IEnumerable<string> Slices() =>
        Types.InAssembly(App).That().ResideInNamespaceStartingWith(Features + ".").GetTypes()
            .Select(type => type.Namespace!.Substring(Features.Length + 1).Split('.')[0])
            .Distinct();

    private static void Holds(ConditionList rule, string name)
    {
        var result = rule.GetResult();
        Assert.True(result.IsSuccessful, $"{name}: {string.Join(", ", result.FailingTypeNames ?? [])}");
    }

    [Fact]
    public void SlicesDoNotDependOnEachOther()
    {
        foreach (var slice in Slices())
        {
            var others = Slices().Where(other => other != slice).Select(other => $"{Features}.{other}").ToArray();
            if (others.Length == 0) continue;
            Holds(Types.InAssembly(App).That().ResideInNamespaceStartingWith($"{Features}.{slice}").ShouldNot().HaveDependencyOnAny(others), $"slice {slice}");
        }
    }

    [Fact]
    public void SharedDependsOnNoSlice() =>
        Holds(Types.InAssembly(App).That().ResideInNamespaceStartingWith(Shared).ShouldNot().HaveDependencyOn(Features), nameof(SharedDependsOnNoSlice));

    [Fact]
    public void DomainIsFreeOfFrameworks() =>
        Holds(Types.InAssembly(App).That().ResideInNamespaceMatching(@"\.Domain(\.|$)").ShouldNot()
            .HaveDependencyOnAny("Microsoft.AspNetCore", "Microsoft.EntityFrameworkCore", "Npgsql", "System.Net.Http", "Microsoft.Extensions"), nameof(DomainIsFreeOfFrameworks));

    [Fact]
    public void DomainDependsOnNothingOutside() =>
        Holds(Types.InAssembly(App).That().ResideInNamespaceMatching(@"\.Domain(\.|$)").ShouldNot()
            .HaveDependencyOnAny(Layers("Application", "Infrastructure", "Endpoints")), nameof(DomainDependsOnNothingOutside));

    [Fact]
    public void ApplicationDoesNotKnowAdapters() =>
        Holds(Types.InAssembly(App).That().ResideInNamespaceMatching(@"\.Application(\.|$)").ShouldNot()
            .HaveDependencyOnAny([.. Layers("Infrastructure", "Endpoints"), "Microsoft.AspNetCore", "Microsoft.EntityFrameworkCore", "Npgsql"]), nameof(ApplicationDoesNotKnowAdapters));

    [Fact]
    public void EndpointsDoNotKnowInfrastructure() =>
        Holds(Types.InAssembly(App).That().ResideInNamespaceMatching(@"\.Endpoints(\.|$)").ShouldNot()
            .HaveDependencyOnAny(Layers("Infrastructure")), nameof(EndpointsDoNotKnowInfrastructure));

    [Fact]
    public void PersistenceStaysInInfrastructure() =>
        Holds(Types.InAssembly(App).That().ResideInNamespaceStartingWith(Features).And().DoNotResideInNamespaceMatching(@"\.Infrastructure(\.|$)")
            .ShouldNot().HaveDependencyOnAny("Microsoft.EntityFrameworkCore", "Npgsql"), nameof(PersistenceStaysInInfrastructure));

    [Fact]
    public void IdentityStaysAtTheEdge() =>
        Holds(Types.InAssembly(App).That().ResideInNamespaceMatching(@"\.(Domain|Application)(\.|$)")
            .ShouldNot().HaveDependencyOnAny("Microsoft.AspNetCore.Authentication", "Microsoft.AspNetCore.Authorization", "Microsoft.IdentityModel", "System.Security.Claims"), nameof(IdentityStaysAtTheEdge));

    private static string[] Layers(params string[] layers) =>
        Slices().SelectMany(slice => layers.Select(layer => $"{Features}.{slice}.{layer}")).ToArray();
}
