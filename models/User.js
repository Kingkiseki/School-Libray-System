//models/User.js
import mongoose from "mongoose";

const userSchema = new mongoose.Schema({
  name: { type: String, required: true },
  email: { type: String, required: true, unique: true },
  password: { type: String, required: true },
  role: { type: String, enum: ['librarian', 'student'], required: true },
  isEmailVerified: { type: Boolean, default: true },
  hasLoggedInBefore: { type: Boolean, default: false }
}, { timestamps: true });

export default mongoose.model("User", userSchema);
