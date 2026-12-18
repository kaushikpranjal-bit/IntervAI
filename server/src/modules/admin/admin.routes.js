const express = require('express');
const router = express.Router();
const authMiddleware = require('../../shared/middlewares/auth.middleware');
const authorizeRoles = require('../../shared/middlewares/role.middleware');
const {
  listUsers,
  updateUser,
  createManagedUser,
  listCompanies,
  listInterviews,
  listQuestionsForModeration,
  listAuditLogs,
  listViolations,
  listReports
} = require('./admin.controller');

router.use(authMiddleware, authorizeRoles('ADMIN'));

router.get('/users', listUsers);
router.post('/users', createManagedUser);
router.patch('/users/:id', updateUser);
router.get('/companies', listCompanies);
router.get('/interviews', listInterviews);
router.get('/questions', listQuestionsForModeration);
router.get('/audit-logs', listAuditLogs);
router.get('/violations', listViolations);
router.get('/reports', listReports);

module.exports = router;
