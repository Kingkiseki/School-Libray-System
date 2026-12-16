//routes/auth.js
import express from "express";
import { signupUser, loginUser, getMe, verifyEmail, checkVerificationStatus, markFirstLoginDone } from "../controllers/authController.js";
import { authMiddleware } from "../middleware/auth.js";

const router = express.Router();

// signup route
router.post("/signup", signupUser);

// check verification status route
router.post("/check-verification", checkVerificationStatus);

// verify email route
router.post("/verify-email", verifyEmail);

// login route
router.post("/login", loginUser);

// get logged-in user info (with optional auth)
router.get("/me", (req, res, next) => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return res.status(401).json({ message: "Not authenticated" });
  }
  authMiddleware(req, res, next);
}, getMe);

// mark first login as done
router.post("/mark-first-login", (req, res, next) => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return res.status(401).json({ message: "Not authenticated" });
  }
  authMiddleware(req, res, next);
}, markFirstLoginDone);

export default router;
