import dotenv from "dotenv";
import mongoose from "mongoose";
import { Borrow, Ebooks, Student } from "../models/index.js";
import { getFineQueue } from "../controllers/borrowController.js";

dotenv.config({ path: "../.env", quiet: true });

const API_BASE = process.env.APP_BASE_URL || "http://localhost:5000";

const postJson = async (path, body) => {
  const res = await fetch(`${API_BASE}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

  let data = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }

  return { ok: res.ok, status: res.status, data };
};

const runFineQueueController = async () => {
  let statusCode = 200;
  let payload = null;

  const req = {};
  const res = {
    status(code) {
      statusCode = code;
      return this;
    },
    json(data) {
      payload = data;
      return this;
    },
  };

  await getFineQueue(req, res);
  return { statusCode, payload };
};

const main = async () => {
  const results = {
    sameEbookTwoUsers: null,
    fineQueueExcludesEbooks: null,
    overdueEbookReturnFineZero: null,
    details: {},
  };

  let borrow1 = null;
  let borrow2 = null;

  try {
    await mongoose.connect(process.env.MONGO_URI);

    const students = await Student.find({ status: "Active" }).limit(2).lean();
    if (students.length < 2) {
      throw new Error("Need at least 2 active students to run this verification.");
    }

    const ebook = await Ebooks.findOne({
      $or: [{ "GDrive Link": { $ne: "" } }, { gdriveLink: { $ne: "" } }],
    }).lean();

    if (!ebook) {
      throw new Error("No e-book with a GDrive link found.");
    }

    results.details.student1 = {
      id: String(students[0]._id),
      name: students[0].fullName,
    };
    results.details.student2 = {
      id: String(students[1]._id),
      name: students[1].fullName,
    };
    results.details.ebook = {
      id: String(ebook._id),
      title: ebook["Book Title"],
    };

    // Start from a clean state for this specific e-book and test users.
    const testStudentIds = [String(students[0]._id), String(students[1]._id)];
    await Borrow.updateMany(
      {
        inventoryItem: ebook._id,
        inventoryType: "Ebooks",
        returned: false,
        student: { $in: testStudentIds },
      },
      {
        $set: {
          returned: true,
          returnedAt: new Date(),
          ebookAccessRevokedAt: new Date(),
          fineCalculated: 0,
          finePaid: 0,
        },
      }
    );

    const borrowReq1 = await postJson("/api/borrow/scan/book", {
      studentId: String(students[0]._id),
      borrowerType: "student",
      inventoryItemId: String(ebook._id),
      inventoryType: "Ebooks",
      action: "borrow",
    });

    const borrowReq2 = await postJson("/api/borrow/scan/book", {
      studentId: String(students[1]._id),
      borrowerType: "student",
      inventoryItemId: String(ebook._id),
      inventoryType: "Ebooks",
      action: "borrow",
    });

    results.details.borrowResponse1 = { status: borrowReq1.status, ok: borrowReq1.ok };
    results.details.borrowResponse2 = { status: borrowReq2.status, ok: borrowReq2.ok };

    borrow1 = borrowReq1.data?.borrow?._id || null;
    borrow2 = borrowReq2.data?.borrow?._id || null;

    results.sameEbookTwoUsers = Boolean(borrowReq1.ok && borrowReq2.ok && borrow1 && borrow2);

    if (!results.sameEbookTwoUsers) {
      throw new Error(
        `Borrow test failed. First: ${borrowReq1.status}, Second: ${borrowReq2.status}`
      );
    }

    const twoHoursAgo = new Date(Date.now() - 2 * 60 * 60 * 1000);
    const oneDayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000);

    await Borrow.findByIdAndUpdate(borrow2, {
      borrowedAt: twoHoursAgo,
      dueDate: oneDayAgo,
    });

    const fineQueueResult = await runFineQueueController();

    const queue = Array.isArray(fineQueueResult.payload) ? fineQueueResult.payload : [];
    const queueBorrowIds = queue.map((q) => String(q.borrowId)).filter(Boolean);
    const queuedBorrows = queueBorrowIds.length
      ? await Borrow.find({ _id: { $in: queueBorrowIds } }, { inventoryType: 1 }).lean()
      : [];

    const hasEbookInFineQueue = queuedBorrows.some((b) => b.inventoryType === "Ebooks");

    results.fineQueueExcludesEbooks = fineQueueResult.statusCode === 200 && !hasEbookInFineQueue;
    results.details.fineQueueCount = queue.length;
    results.details.fineQueueHasEbook = hasEbookInFineQueue;

    const returnReq = await postJson("/api/borrow/scan/book", {
      studentId: String(students[1]._id),
      borrowerType: "student",
      inventoryItemId: String(ebook._id),
      inventoryType: "Ebooks",
      action: "return",
    });

    const updatedBorrow2 = await Borrow.findById(borrow2).lean();
    const returnedFine = Number(returnReq.data?.fine ?? updatedBorrow2?.fineCalculated ?? 0);

    results.overdueEbookReturnFineZero = returnReq.ok && returnedFine === 0;
    results.details.returnResponse = { status: returnReq.status, ok: returnReq.ok, fine: returnedFine };

    // Cleanup first borrow so test does not leave an active checkout.
    await postJson("/api/borrow/scan/book", {
      studentId: String(students[0]._id),
      borrowerType: "student",
      inventoryItemId: String(ebook._id),
      inventoryType: "Ebooks",
      action: "return",
    });

    console.log(JSON.stringify(results, null, 2));
  } catch (error) {
    results.details.error = error.message;
    console.log(JSON.stringify(results, null, 2));
    process.exitCode = 1;
  } finally {
    await mongoose.disconnect();
  }
};

main();
