//models/VerificationToken.js
import mongoose from "mongoose";

const verificationTokenSchema = new mongoose.Schema({
  email: { type: String, required: true, unique: true },
  fullName: { type: String, required: true },
  password: { type: String, required: true },
  role: { type: String, enum: ['librarian', 'student'], required: true },
  verificationCode: { type: String, required: true },
  verificationCodeExpiry: { type: Date, required: true },
  createdAt: { type: Date, default: Date.now, expires: 600 } // Auto-delete after 10 minutes
}, { timestamps: true });

export default mongoose.model("VerificationToken", verificationTokenSchema);
