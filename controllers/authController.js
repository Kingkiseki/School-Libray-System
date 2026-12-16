import { User, VerificationToken } from "../models/index.js";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { sendVerificationEmail } from "../services/emailService.js";

// Generate verification code
const generateVerificationCode = () => {
  return Math.floor(100000 + Math.random() * 900000).toString();
};

// Signup - Step 1: Create temporary verification token (DO NOT create user yet)
export const signupUser = async (req, res) => {
  const { fullName, email, password, role } = req.body;
  try {
    // Check if user already exists (fully verified)
    const existingUser = await User.findOne({ email });
    if (existingUser) {
      return res.status(400).json({ message: "User already exists" });
    }

    // Delete any old verification token for this email
    await VerificationToken.deleteOne({ email });

    const hashedPassword = await bcrypt.hash(password, 10);
    const verificationCode = generateVerificationCode();
    const verificationCodeExpiry = new Date(Date.now() + 5 * 60 * 1000); // 5 minutes

    // Create temporary verification token (NOT the user account yet)
    const verificationToken = new VerificationToken({
      email,
      fullName,
      password: hashedPassword,
      role: role || 'librarian',
      verificationCode,
      verificationCodeExpiry
    });
    await verificationToken.save();

    // Send verification email
    const emailResult = await sendVerificationEmail(email, verificationCode);
    
    if (!emailResult.success) {
      // Delete verification token if email fails to send
      await VerificationToken.deleteOne({ email });
      console.error("Email send error:", emailResult.error);
    }

    // Return verification code in response for development/testing
    // In production, you would remove this or guard it behind NODE_ENV check
    res.status(201).json({ 
      message: "Verification code sent! Please check your email or use the code below.",
      email: email,
      verificationCode: verificationCode, // For development/testing only
      verificationCodeExpiry: verificationCodeExpiry
    });
  } catch (err) {
    console.error("Signup error:", err);
    res.status(500).json({ message: err.message });
  }
};

// Verify email with code - THIS IS WHERE ACCOUNT IS ACTUALLY CREATED
export const verifyEmail = async (req, res) => {
  const { email, verificationCode } = req.body;
  try {
    // Find the verification token
    const verificationToken = await VerificationToken.findOne({ email });
    
    if (!verificationToken) {
      return res.status(400).json({ message: "Verification request not found. Please sign up again." });
    }

    // Check if code is expired
    if (new Date() > verificationToken.verificationCodeExpiry) {
      await VerificationToken.deleteOne({ email });
      return res.status(400).json({ message: "Verification code has expired. Please sign up again." });
    }

    // Check if code is correct
    if (verificationToken.verificationCode !== verificationCode) {
      return res.status(400).json({ message: "Invalid verification code" });
    }

    // Create the actual user account after successful verification
    const user = new User({
      name: verificationToken.fullName,
      email: verificationToken.email,
      password: verificationToken.password,
      role: verificationToken.role,
      isEmailVerified: true,
      verificationCode: null,
      verificationCodeExpiry: null
    });
    await user.save();

    // Delete the verification token
    await VerificationToken.deleteOne({ email });

    res.json({ 
      message: "Email verified successfully! Your account has been created. Please log in.",
      email: email,
      success: true
    });
  } catch (err) {
    console.error("Email verification error:", err);
    res.status(500).json({ message: err.message });
  }
};

// Login
export const loginUser = async (req, res) => {
  const { email, password } = req.body;
  try {
    const user = await User.findOne({ email });
    if (!user) return res.status(400).json({ message: "Invalid credentials" });

    if (!user.isEmailVerified) {
      return res.status(400).json({ message: "Please verify your email before logging in" });
    }

    const isMatch = await bcrypt.compare(password, user.password);
    if (!isMatch)
      return res.status(400).json({ message: "Invalid credentials" });

    // Ensure secret is a string
    if (!process.env.JWT_SECRET || typeof process.env.JWT_SECRET !== "string") {
      return res.status(500).json({ message: "Server misconfigured: JWT_SECRET missing" });
    }

    const token = jwt.sign({ id: user._id }, process.env.JWT_SECRET, {
      expiresIn: "24h",
    });

    res.json({ token });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

// Get logged in user
export const getMe = async (req, res) => {
  try {
    const user = await User.findById(req.userId).select("-password");
    if (!user) return res.status(404).json({ message: "User not found" });
    res.json(user);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

// Mark first login as completed
export const markFirstLoginDone = async (req, res) => {
  try {
    console.log("markFirstLoginDone called for userId:", req.userId);
    
    if (!req.userId) {
      console.error("No userId in request");
      return res.status(400).json({ message: "User ID not found in request" });
    }
    
    // Use findByIdAndUpdate to avoid full document validation
    const updatedUser = await User.findByIdAndUpdate(
      req.userId,
      { $set: { hasLoggedInBefore: true } },
      { new: true, runValidators: false }
    );
    
    if (!updatedUser) {
      console.error("User not found in database:", req.userId);
      return res.status(404).json({ message: "User not found" });
    }
    
    console.log("First login marked successfully for user:", updatedUser.email);
    res.json({ message: "First login marked as done", success: true });
  } catch (err) {
    console.error("Error in markFirstLoginDone:", err);
    res.status(500).json({ message: err.message, error: err.toString() });
  }
};

// Check verification status
export const checkVerificationStatus = async (req, res) => {
  const { email } = req.body;
  try {
    const verificationToken = await VerificationToken.findOne({ email });
    
    if (!verificationToken) {
      return res.json({ hasPendingVerification: false });
    }

    // Check if code is expired
    const isExpired = new Date() > verificationToken.verificationCodeExpiry;
    
    if (isExpired) {
      await VerificationToken.deleteOne({ email });
      return res.json({ hasPendingVerification: false });
    }

    res.json({ 
      hasPendingVerification: true,
      fullName: verificationToken.fullName,
      role: verificationToken.role,
      verificationCodeExpiry: verificationToken.verificationCodeExpiry
    });
  } catch (err) {
    console.error("Check verification status error:", err);
    res.status(500).json({ message: err.message });
  }
};
