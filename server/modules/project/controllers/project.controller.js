// modules/project/controllers/project.controller.js
const { ProjectService } = require("../services/project.service");
const { TestCaseExportService } = require("../../testCase/services/testCaseExport.service");
const { ApiResponse } = require("../../../shared/response/apiResponse");
const { toProjectResponse } = require("../dto/project.dto");

class ProjectController {
  static async fetchAll(req, res, next) {
    try {
      const result = await ProjectService.Instance.fetchProjects(
        req.user,
        req.validated.query
      );
      res
        .status(200)
        .json(
          ApiResponse.ok(
            "Projects fetched",
            result.data.map(toProjectResponse),
            result.meta
          )
        );
    } catch (err) {
      next(err);
    }
  }

  // GET /projects/match?site=<page address>|repository=<git remote>
  static async match(req, res, next) {
    try {
      const result = await ProjectService.Instance.matchProject(req.user, req.validated.query);
      res.status(200).json(ApiResponse.ok("Project matched", result));
    } catch (err) {
      next(err);
    }
  }

  static async fetchById(req, res, next) {
    try {
      const project = await ProjectService.Instance.getProject(
        req.user,
        req.validated.params.id
      );
      res.status(200).json(ApiResponse.ok("Project fetched", toProjectResponse(project)));
    } catch (err) {
      next(err);
    }
  }

  static async create(req, res, next) {
    try {
      const project = await ProjectService.Instance.createProject(
        req.user,
        req.validated.body
      );
      res
        .status(201)
        .json(ApiResponse.created("Project created", toProjectResponse(project)));
    } catch (err) {
      next(err);
    }
  }

  static async update(req, res, next) {
    try {
      const project = await ProjectService.Instance.updateProject(
        req.user,
        req.validated.params.id,
        req.validated.body
      );
      res.status(200).json(ApiResponse.ok("Project updated", toProjectResponse(project)));
    } catch (err) {
      next(err);
    }
  }

  // GET /projects/:id/export — streams every suite in the project as one .xlsx, one sheet per suite.
  static async exportProject(req, res, next) {
    try {
      const { buffer, filename } = await TestCaseExportService.Instance.exportProject(
        req.user,
        req.validated.params.id
      );
      res.setHeader(
        "Content-Type",
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
      );
      res.setHeader("Content-Disposition", `attachment; filename=${filename}`);
      res.status(200).send(Buffer.from(buffer));
    } catch (err) {
      next(err);
    }
  }

  static async remove(req, res, next) {
    try {
      await ProjectService.Instance.deleteProject(
        req.user,
        req.validated.params.id
      );
      res.status(200).json(ApiResponse.ok("Project deleted", null));
    } catch (err) {
      next(err);
    }
  }
}

module.exports = { ProjectController };
