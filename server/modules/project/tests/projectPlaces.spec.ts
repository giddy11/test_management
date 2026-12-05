// modules/project/tests/projectPlaces.spec.ts
// Where a project lives (domain/projectPlaces.ts) and picking the project for a
// website or repository (ProjectService.matchProject).
import { normalizeRepository, normalizeSite, repositoryMatches, siteMatches } from "../domain/projectPlaces";
import { matchProjectSchema, updateProjectSchema } from "../validators/project.schema";
import { ProjectService } from "../services/project.service";

const { actorFor } = require("../../../test/actors");

describe("normalizeSite", () => {
  it.each([
    ["https://App.Example.com/contacts?x=1", "app.example.com"],
    ["app.example.com", "app.example.com"],
    ["*.Example.com", "*.example.com"],
    ["localhost:3000", "localhost:3000"],
    ["http://127.0.0.1:8080/", "127.0.0.1:8080"],
  ])("%s → %s", (input, out) => expect(normalizeSite(input)).toBe(out));

  it.each(["", "ftp://example.com", "*.com", "*.127.0.0.1", "not a site", "https://user:pw@example.com"])("refuses %p", (input) =>
    expect(normalizeSite(input)).toBeNull()
  );
});

describe("normalizeRepository", () => {
  it.each([
    ["https://github.com/Acme/Portal.git", "github.com/acme/portal"],
    ["git@github.com:Acme/Portal.git", "github.com/acme/portal"],
    ["ssh://git@gitlab.example.com:2222/team/sub/app", "gitlab.example.com/team/sub/app"],
    ["github.com/acme/portal/", "github.com/acme/portal"],
    ["https://dev.azure.com/acme/Portal/_git/web", "dev.azure.com/acme/portal/_git/web"],
  ])("%s → %s", (input, out) => expect(normalizeRepository(input)).toBe(out));

  it.each(["", "acme/portal", "https://github.com/acme", "not a repo"])("refuses %p", (input) => expect(normalizeRepository(input)).toBeNull());
});

describe("matching", () => {
  it("matches a site by host, any port unless the site has one, and subdomains with *.", () => {
    expect(siteMatches(["app.example.com"], "https://app.example.com/contacts")).toBe(true);
    expect(siteMatches(["app.example.com"], "https://www.example.com/")).toBe(false);
    expect(siteMatches(["localhost"], "http://localhost:5173/")).toBe(true);
    expect(siteMatches(["localhost:3000"], "http://localhost:5173/")).toBe(false);
    expect(siteMatches(["*.example.com"], "https://staging.app.example.com/")).toBe(true);
    expect(siteMatches(["*.example.com"], "https://example.com/")).toBe(true);
    expect(siteMatches(["*.example.com"], "https://badexample.com/")).toBe(false);
  });

  it("matches a repository whatever form the remote takes", () => {
    expect(repositoryMatches(["github.com/acme/portal"], "git@github.com:acme/portal.git")).toBe(true);
    expect(repositoryMatches(["github.com/acme/portal"], "https://github.com/acme/other")).toBe(false);
  });
});

describe("project validators", () => {
  const id = "11111111-1111-4111-8111-111111111111";
  it("stores sites and repositories normalised, without duplicates", () => {
    const parsed = updateProjectSchema.parse({
      params: { id },
      body: { sites: ["https://App.example.com/x", "app.example.com"], repositories: ["git@github.com:Acme/Portal.git"] },
    });
    expect(parsed.body).toMatchObject({ sites: ["app.example.com"], repositories: ["github.com/acme/portal"] });
  });

  it("names the entry it can't use", () => {
    const r = updateProjectSchema.safeParse({ params: { id }, body: { sites: ["ftp://x.example.com"] } });
    expect(r.success).toBe(false);
    expect(JSON.stringify(r.error?.issues)).toContain("ftp://x.example.com");
  });

  it("needs a site or a repository to match", () => {
    expect(matchProjectSchema.safeParse({ query: {} }).success).toBe(false);
    expect(matchProjectSchema.safeParse({ query: { site: "https://app.example.com/" } }).success).toBe(true);
  });
});

describe("ProjectService.matchProject", () => {
  const actor = actorFor("admin", { id: "u1", organizationId: "org-1" });
  const project = (id: string, sites: string[] = [], repositories: string[] = []) => ({ id, sites, repositories });
  function service(projects: unknown[], history: { projectId: string; n: number }[] = []) {
    const projectRepo = {
      fetchPaginated: jest.fn().mockResolvedValue({ data: projects, meta: {} }),
      bugCountsByEnvironment: jest.fn().mockResolvedValue(history),
    };
    return { svc: new ProjectService(projectRepo as any, {} as any, {} as any, {} as any, {} as any), projectRepo };
  }

  it("picks the project that lists the site, an exact site before a *. one", async () => {
    const { svc } = service([project("wild", ["*.example.com"]), project("exact", ["app.example.com"])]);
    await expect(svc.matchProject(actor, { site: "https://app.example.com/contacts" })).resolves.toEqual({ projectId: "exact", source: "listed" });
  });

  it("picks the project that lists the repository", async () => {
    const { svc } = service([project("a"), project("b", [], ["github.com/acme/portal"])]);
    await expect(svc.matchProject(actor, { repository: "git@github.com:acme/portal.git" })).resolves.toEqual({ projectId: "b", source: "listed" });
  });

  it("falls back to where the site's bugs were filed, among projects that list no sites", async () => {
    const { svc, projectRepo } = service([project("a"), project("b"), project("listed", ["other.example.com"])], [{ projectId: "b", n: 6 }, { projectId: "a", n: 1 }]);
    await expect(svc.matchProject(actor, { site: "https://app.example.com/x" })).resolves.toEqual({ projectId: "b", source: "history" });
    expect(projectRepo.bugCountsByEnvironment).toHaveBeenCalledWith(["a", "b"], "%app.example.com%");
  });

  it("doesn't guess when the history is close", async () => {
    const { svc } = service([project("a"), project("b")], [{ projectId: "b", n: 3 }, { projectId: "a", n: 2 }]);
    await expect(svc.matchProject(actor, { site: "https://app.example.com/" })).resolves.toEqual({ projectId: null, source: null });
  });
});
