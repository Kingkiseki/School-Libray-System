// backend/controllers/borrowController.js
// FOCUSED ON BORROW/RETURN LOGIC WITH NEW INVENTORY MODELS
import { 
  MasterList, 
  LibraryCollection, 
  ListofBookHoldings, 
  Ebooks, 
  Borrow, 
  Student,
  Teacher,
  getInventoryModel,
  findById,
  updateItem
} from "../models/index.js";
import { sendBorrowConfirmation, sendReturnConfirmation } from "../services/emailService.js";
import crypto from "crypto";

const EBOOK_LOAN_DAYS = 3;
const APP_BASE_URL = process.env.APP_BASE_URL || "http://localhost:5000";

const getEbookDriveLink = (ebookItem) => {
  if (!ebookItem) return "";
  return (
    ebookItem["GDrive Link"] ||
    ebookItem["Google Drive Link"] ||
    ebookItem.gdriveLink ||
    ebookItem.driveLink ||
    ebookItem.link ||
    ""
  );
};

const buildEbookAccessPayload = (inventoryType, inventoryItem, borrowedAt) => {
  if (inventoryType !== "Ebooks") return null;

  const sourceLink = getEbookDriveLink(inventoryItem);
  if (!sourceLink) {
    return {
      hasAccessLink: false,
      reason: "missing-source-link",
    };
  }

  const expiresAt = new Date(borrowedAt);
  expiresAt.setDate(expiresAt.getDate() + EBOOK_LOAN_DAYS);

  const accessToken = crypto.randomBytes(24).toString("hex");
  const accessUrl = `${APP_BASE_URL}/api/borrow/ebook-access/${accessToken}`;

  return {
    hasAccessLink: true,
    sourceLink,
    expiresAt,
    accessToken,
    accessUrl,
  };
};

// helper: normalize scanner input (handles various formats)
const normalizePhysicalId = (id) => {
  if (!id || typeof id !== "string") return id;
  
  console.log("Normalizing physical ID:", id);
  
  // For your scanner format, just clean up delimiters but keep alphanumeric
  let cleaned = id.replace(/[@\*\^\?]+/g, '').trim();
  
  console.log("Normalized to:", cleaned);
  return cleaned;
};

// Helper: Get inventory model by type
const getBorrowInventoryModel = (type) => {
  switch (type) {
    case "ListofBookHoldings":
      return ListofBookHoldings;
    case "MasterList":
      return MasterList;
    case "Ebooks":
      return Ebooks;
    case "LibraryCollection":
      return LibraryCollection;
    default:
      throw new Error(`Unknown inventory type: ${type}`);
  }
};

const normalizeText = (value) =>
  String(value || "")
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase();

const getInventoryItemTitle = (inventoryItem) =>
  inventoryItem?.["Book Title"] ||
  inventoryItem?.bookTitle ||
  inventoryItem?.booktitle ||
  inventoryItem?.title ||
  inventoryItem?.name ||
  inventoryItem?.Title ||
  "";

const getInventoryItemAuthor = (inventoryItem, inventoryType) => {
  const author = inventoryItem?.Author || inventoryItem?.author || "";
  if (author && String(author).trim() !== "") return author;

  if (inventoryType === "LibraryCollection") {
    return (
      inventoryItem?.["Course Name"] ||
      inventoryItem?.["Gen Ed Prof Ed"] ||
      inventoryItem?.["Collection Type"] ||
      ""
    );
  }

  return "";
};

// Helper: Check if a book is borrowed across all inventory types (same title + author)
const checkBookBorrowedAcrossCategories = async (bookTitle, bookAuthor, options = {}) => {
  const normalizedTitle = normalizeText(bookTitle);
  const normalizedAuthor = normalizeText(bookAuthor);

  if (!normalizedTitle || normalizedTitle === "unknown book" || normalizedTitle === "untitled book") {
    return { isBorrowed: false };
  }

  const activeBorrows = await Borrow.find({
    returned: false,
    inventoryType: { $in: ["MasterList", "LibraryCollection", "ListofBookHoldings"] },
  })
    .select("inventoryItem inventoryType bookTitle bookAuthor")
    .lean();

  for (const record of activeBorrows) {
    const isSameItem =
      options.excludeInventoryItemId &&
      options.excludeInventoryType &&
      String(record.inventoryItem) === String(options.excludeInventoryItemId) &&
      record.inventoryType === options.excludeInventoryType;

    if (isSameItem) continue;

    if (options.currentInventoryType && record.inventoryType === options.currentInventoryType) {
      continue;
    }

    const recordTitle = normalizeText(record.bookTitle);
    if (!recordTitle || recordTitle !== normalizedTitle) {
      continue;
    }

    // Author check is optional: only enforce when both sides are known and non-generic.
    const recordAuthor = normalizeText(record.bookAuthor);
    const bothAuthorsUsable =
      normalizedAuthor &&
      recordAuthor &&
      normalizedAuthor !== "unknown author" &&
      recordAuthor !== "unknown author";

    if (bothAuthorsUsable && normalizedAuthor !== recordAuthor) {
      continue;
    }

    return {
      isBorrowed: true,
      borrowedFrom: record.inventoryType,
      borrowRecord: record,
    };
  }

  return { isBorrowed: false };
};

// Helper: Find inventory item by various criteria
const findInventoryItem = async (query) => {
  const searchCriteria = [];
  
  // Search in ListofBookHoldings (physical books)
  if (query.title) {
    searchCriteria.push({
      model: ListofBookHoldings,
      type: "ListofBookHoldings",
      query: { booktitle: new RegExp(query.title, 'i') }
    });
  }
  if (query.author) {
    searchCriteria.push({
      model: ListofBookHoldings,
      type: "ListofBookHoldings", 
      query: { author: new RegExp(query.author, 'i') }
    });
  }
  
  // Search in MasterList
  if (query.title) {
    searchCriteria.push({
      model: MasterList,
      type: "MasterList",
      query: { "Book Title": new RegExp(query.title, 'i') }
    });
  }
  if (query.author) {
    searchCriteria.push({
      model: MasterList,
      type: "MasterList",
      query: { Author: new RegExp(query.author, 'i') }
    });
  }
  
  // Search by ID if provided
  if (query.id) {
    for (const type of ["ListofBookHoldings", "MasterList", "Ebooks"]) {
      searchCriteria.push({
        model: getBorrowInventoryModel(type),
        type: type,
        query: { _id: query.id }
      });
    }
  }
  
  // Execute searches
  for (const criteria of searchCriteria) {
    try {
      const item = await criteria.model.findOne(criteria.query);
      if (item) {
        return { item, type: criteria.type };
      }
    } catch (error) {
      console.log(`Search failed for ${criteria.type}:`, error.message);
    }
  }
  
  return null;
};

// config: loan period (days) and fine per day
const LOAN_DAYS = 7;
const FINE_PER_DAY = 10; // currency units per day
const FINE_QUEUE_TEST_WINDOW_MINUTES = 1; // testing mode: queue starts after 1 minute
const FINE_TEST_INTERVAL_MINUTES = 4320; // 3 days in minutes (students pay fine after 3 days of borrowing)
const FINE_TEST_AMOUNT_PER_INTERVAL = 30; // fine amount per 3-day interval
// Note: Teachers are exempt from paying fines - see getFineQueue() and returnBook()

// GET all borrow records
export const getBorrowRecords = async (req, res) => {
  try {
    const records = await Borrow.find()
      .populate("student", "fullName studentNumber")
      .sort({ borrowedAt: -1 });
    
    // Populate inventory items manually since mongoose doesn't support dynamic refs
    const populatedRecords = await Promise.all(records.map(async (record) => {
      const recordObj = record.toObject();
      
      if (record.inventoryType && record.inventoryItem) {
        try {
          const typeMap = {
            'ListofBookHoldings': 'bookholdings',
            'MasterList': 'masterlist',
            'Ebooks': 'ebooks',
            'LibraryCollection': 'librarycollection'
          };
          const serviceType = typeMap[record.inventoryType] || record.inventoryType.toLowerCase();
          console.log(` Populating inventory item: ${record.inventoryItem} from ${serviceType}`);
          const inventoryItem = await findById(serviceType, record.inventoryItem);
          recordObj.inventoryItemData = inventoryItem;
          console.log(` Successfully populated: ${inventoryItem?.["Book Title"] || inventoryItem?.title}`);
        } catch (error) {
          console.log(" Failed to populate inventory item:", error.message);
        }
      }
      
      return recordObj;
    }));
    
    res.json(populatedRecords);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

// BORROW a book (supports both manual and QR with new inventory system for students and teachers)
export const borrowBook = async (req, res) => {
  try {
    const { 
      studentId, 
      studentNumber,
      teacherId,
      borrowerType,
      inventoryItemId,
      inventoryType,
      // Book search criteria
      title,
      author,
      method 
    } = req.body;
    
    console.log(" Borrow Request:", { 
      studentId, studentNumber, teacherId, borrowerType, inventoryItemId, inventoryType, title, author, method 
    });
    
    // Find borrower (student or teacher)
    let borrower = null;
    let actualBorrowerType = borrowerType || "student";
    
    if (teacherId || borrowerType === "teacher") {
      borrower = await Teacher.findById(teacherId);
      actualBorrowerType = "teacher";
      console.log(" Looking up teacher for borrowing:", teacherId);
    } else {
      // Find student
      if (studentId) {
        borrower = await Student.findById(studentId);
      } else if (studentNumber) {
        borrower = await Student.findOne({ studentNumber: studentNumber });
      }
      actualBorrowerType = "student";
      console.log(" Looking up student for borrowing:", { studentId, studentNumber });
    }
    
    if (!borrower) {
      return res.status(404).json({ 
        message: actualBorrowerType === "teacher" ? "Teacher not found" : "Student not found" 
      });
    }

    // Check if student is active
    if (actualBorrowerType === "student" && borrower.status !== 'Active') {
      return res.status(403).json({ message: `Student is ${borrower.status.toLowerCase()} and cannot borrow books` });
    }

    // Find inventory item
    let inventoryItem = null;
    let itemType = null;
    
    if (inventoryItemId && inventoryType) {
      // Direct inventory item lookup
      const typeMap = {
        'ListofBookHoldings': 'bookholdings',
        'MasterList': 'masterlist',
        'Ebooks': 'ebooks',
        'LibraryCollection': 'librarycollection'
      };
      const serviceType = typeMap[inventoryType] || inventoryType.toLowerCase();
      inventoryItem = await findById(serviceType, inventoryItemId);
      itemType = inventoryType;
    } else if (title || author) {
      // Search by title/author
      const result = await findInventoryItem({ title, author });
      if (result) {
        inventoryItem = result.item;
        itemType = result.type;
      }
    }
    
    if (!inventoryItem) {
      return res.status(404).json({ message: "Book/Item not found" });
    }

    const activeBorrowCountForItem = await Borrow.countDocuments({
      inventoryItem: inventoryItem._id,
      inventoryType: itemType,
      returned: false,
    });

    // Single-copy collections: block once there is any active borrow.
    if ((itemType === "MasterList" || itemType === "Ebooks") && activeBorrowCountForItem > 0) {
      const itemTitle = getInventoryItemTitle(inventoryItem) || "Unknown Item";
      return res.status(409).json({
        message: "This Book is already borrowed, Please select another book",
        type: "duplicate_borrow",
        bookName: itemTitle,
      });
    }

    // Library Collection can have multiple copies.
    if (itemType === "LibraryCollection") {
      const totalCopies = parseInt(inventoryItem["No of Book Copies"] || "1", 10) || 1;
      if (activeBorrowCountForItem >= totalCopies) {
        const itemTitle = getInventoryItemTitle(inventoryItem) || "Unknown Book";
        return res.status(400).json({
          message: `All ${totalCopies} ${totalCopies === 1 ? "copy" : "copies"} of this book ${totalCopies === 1 ? "is" : "are"} currently borrowed. Please select a different book or wait for it to be returned.`,
          type: "out_of_stock",
          bookName: itemTitle,
          totalCopies,
          borrowedCopies: activeBorrowCountForItem,
          availableCopies: 0,
        });
      }
    }

    if (itemType !== "Ebooks") {
      const crossCategoryCheck = await checkBookBorrowedAcrossCategories(
        getInventoryItemTitle(inventoryItem),
        getInventoryItemAuthor(inventoryItem, itemType),
        {
          currentInventoryType: itemType,
          excludeInventoryItemId: inventoryItem._id,
          excludeInventoryType: itemType,
        }
      );

      if (crossCategoryCheck.isBorrowed) {
        return res.status(400).json({
          message: `⚠️ This book is currently borrowed from another category (${crossCategoryCheck.borrowedFrom}). The same physical book exists in multiple categories and can only be borrowed once at a time. Please select a different book or wait for it to be returned.`,
          bookName: getInventoryItemTitle(inventoryItem) || "Unknown Book",
          borrowedFrom: crossCategoryCheck.borrowedFrom,
          currentCategory: itemType,
          type: "cross_category_borrowed",
        });
      }
    }
    
    // Check availability for physical books - Use correct field name "Volumes" (capital V)
    if (itemType === "ListofBookHoldings" && inventoryItem.Volumes <= 0) {
      return res.status(400).json({ message: "This Books is out of Copy for now, Please select a different book to borrow" });
    }
    
    // Reduce available copies for physical books - Use correct field name "Volumes" (capital V)
    if (itemType === "ListofBookHoldings" && inventoryItem.Volumes > 0) {
      await updateItem('bookholdings', inventoryItem._id, { $inc: { Volumes: -1 } });
    }

    const borrowedAt = new Date();
    const loanDays = itemType === "Ebooks" ? EBOOK_LOAN_DAYS : LOAN_DAYS;
    const dueDate = new Date(borrowedAt);
    dueDate.setDate(dueDate.getDate() + loanDays);

    const borrowData = {
      borrowedAt,
      dueDate,
      method: method || "manual",
      borrowerType: actualBorrowerType,
    };
    
    // Add borrower reference based on type
    if (actualBorrowerType === "teacher") {
      borrowData.teacher = borrower._id;
    } else {
      borrowData.student = borrower._id;
    }
    
    // Add inventory item reference
    borrowData.inventoryItem = inventoryItem._id;
    borrowData.inventoryType = itemType;
    
    // Store book details for faster access - try multiple field name variations
    let storedBookTitle = inventoryItem["Book Title"] || 
                         inventoryItem.bookTitle ||
                         inventoryItem.booktitle || 
                         inventoryItem.title ||
                         inventoryItem.name ||
                         inventoryItem.Title;
    let storedBookAuthor = inventoryItem.Author || 
                          inventoryItem.author;
    
    // Special handling for Library Collection items without author
    if ((!storedBookAuthor || storedBookAuthor.trim() === "") && itemType === "LibraryCollection") {
      // Use Course Name, Gen Ed, or Collection Type as author substitute
      storedBookAuthor = inventoryItem["Course Name"] || 
                        inventoryItem["Gen Ed Prof Ed"] || 
                        inventoryItem["Collection Type"] || 
                        "Course Material";
    }
    
    // If no title found, use "Untitled Book" instead of identifier fields
    if (!storedBookTitle || (typeof storedBookTitle === 'string' && storedBookTitle.trim() === "")) {
      storedBookTitle = "Untitled Book";
      console.log(" Warning: Book has no title. Using 'Untitled Book' for:", {
        inventoryItemId: inventoryItem._id,
        inventoryType: itemType
      });
    }
    
    borrowData.bookTitle = storedBookTitle;
    borrowData.bookAuthor = storedBookAuthor || "Unknown Author";

    const ebookAccess = buildEbookAccessPayload(itemType, inventoryItem, borrowedAt);
    if (ebookAccess?.hasAccessLink) {
      borrowData.ebookAccessToken = ebookAccess.accessToken;
      borrowData.ebookSourceLink = ebookAccess.sourceLink;
      borrowData.ebookAccessExpiresAt = ebookAccess.expiresAt;
      borrowData.ebookAccessRevokedAt = null;
    }

    const borrow = new Borrow(borrowData);
    await borrow.save();
    
    // Send email notification
    const borrowerEmail = actualBorrowerType === "teacher" 
      ? borrower.contacts?.email 
      : borrower.email;
    const borrowerName = borrower.fullName;
    
    if (borrowerEmail) {
      try {
        const bookTitle = inventoryItem["Book Title"] || inventoryItem.booktitle || inventoryItem.title || "Unknown Book";
        const bookAuthor = inventoryItem.Author || inventoryItem.author || "Unknown Author";
        
        await sendBorrowConfirmation(
          borrowerEmail,
          borrowerName,
          bookTitle,
          bookAuthor,
          dueDate,
          ebookAccess?.hasAccessLink
            ? {
                ebookAccessUrl: ebookAccess.accessUrl,
                ebookAccessExpiresAt: ebookAccess.expiresAt,
              }
            : {}
        );
        console.log(` Borrow confirmation email sent to ${borrowerEmail}`);
      } catch (emailError) {
        console.error(' Failed to send borrow confirmation email:', emailError);
        // Don't fail the borrowing process if email fails
      }
    }

    // SMS notifications removed
    
    // Populate the borrow record with student details
    const populated = await Borrow.findById(borrow._id)
      .populate("student", "fullName studentNumber");
    
    // Add inventory item data if applicable  
    if (populated.inventoryType && populated.inventoryItem) {
      try {
        const model = getBorrowInventoryModel(populated.inventoryType);
        const inventoryItemData = await model.findById(populated.inventoryItem);
        populated.inventoryItemData = inventoryItemData;
      } catch (error) {
        console.log("Failed to populate inventory item:", error.message);
      }
    }
      
    res.status(201).json(populated);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

// RETURN a book (manual)
export const returnBook = async (req, res) => {
  try {
    const { borrowId } = req.params;
    const borrow = await Borrow.findById(borrowId).populate('student', 'fullName email studentNumber');
    if (!borrow) return res.status(404).json({ message: "Borrow record not found" });
    if (borrow.returned) return res.status(400).json({ message: "Already returned" });

    const now = new Date();
    borrow.returned = true;
    borrow.returnedAt = now;
    if (borrow.inventoryType === "Ebooks") {
      borrow.ebookAccessRevokedAt = now;
    }

    // calculate fine (only for students, teachers are exempt from fines)
    let fine = 0;
    let returnStatus = 'on-time';
    let daysDiff = 0;

    if (borrow.inventoryType !== "Ebooks" && borrow.dueDate) {
      const dueDate = new Date(borrow.dueDate);
      const timeDiff = now - dueDate;
      daysDiff = Math.ceil(timeDiff / (1000 * 60 * 60 * 24));

      // Only charge fines for students, NOT for teachers
      if (borrow.borrowerType === "student") {
        if (timeDiff > 0) {
          // Late return
          returnStatus = 'late';
          fine = daysDiff * FINE_PER_DAY;
        } else if (timeDiff < -86400000) { // More than 1 day early
          // Early return
          returnStatus = 'early';
          daysDiff = Math.abs(daysDiff); // Make positive for display
        }
        // else: on-time (within 1 day of due date)
      } else if (borrow.borrowerType === "teacher") {
        // Teachers are exempt from fines
        returnStatus = 'on-time';
        fine = 0;
        console.log(" Teacher returning book - no fine charged per institution policy");
      }
    }

    borrow.fineCalculated = fine;
    borrow.finePaid = 0;

    await borrow.save();

    // Restore inventory item quantity/volumes - Use correct field name "Volumes" (capital V)
    if (borrow.inventoryType && borrow.inventoryItem) {
      if (borrow.inventoryType === "ListofBookHoldings") {
        await ListofBookHoldings.findByIdAndUpdate(borrow.inventoryItem, { $inc: { Volumes: 1 } });
      }
      // MasterList, LibraryCollection, and Ebooks don't have quantity tracking typically
    }

    // Get book details for email
    let bookTitle = 'Unknown Title';
    let bookAuthor = 'Unknown Author';

    if (borrow.inventoryType && borrow.inventoryItem) {
      try {
        const model = getBorrowInventoryModel(borrow.inventoryType);
        const inventoryItem = await model.findById(borrow.inventoryItem);
        if (inventoryItem) {
          bookTitle = inventoryItem["Book Title"] || inventoryItem.Title || 'Unknown Title';
          bookAuthor = inventoryItem.Author || 'Unknown Author';
        }
      } catch (error) {
        console.log("Failed to get book details for email:", error.message);
      }
    }

    // Send return confirmation email
    if (borrow.student && borrow.student.email) {
      try {
        await sendReturnConfirmation(
          borrow.student.email,
          borrow.student.fullName,
          bookTitle,
          bookAuthor,
          returnStatus,
          daysDiff,
          fine
        );
      } catch (emailError) {
        console.error('Failed to send return confirmation email:', emailError);
        // Don't fail the return operation if email fails
      }
    }

    res.json({ message: "Book returned", borrow, fine, returnStatus });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

// DEPRECATED: Legacy QR borrowing functions removed - use new inventory system

// Activities (recent borrows/returns)
export const getBorrowActivities = async (req, res) => {
  try {
    const activities = await Borrow.find()
      .populate("student", "fullName studentNumber")
      .populate("teacher", "fullName teacherNumber")
      .sort({ updatedAt: -1 })
      .limit(50);
    
    // Populate inventory items manually
    const populatedActivities = await Promise.all(activities.map(async (activity) => {
      const activityObj = activity.toObject();
      
      if (activity.inventoryType && activity.inventoryItem) {
        try {
          const model = getBorrowInventoryModel(activity.inventoryType);
          const inventoryItem = await model.findById(activity.inventoryItem);
          activityObj.inventoryItemData = inventoryItem;
        } catch (error) {
          console.log("Failed to populate inventory item:", error.message);
        }
      }
      
      return activityObj;
    }));
    
    res.json(populatedActivities);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

// Fine queue (all not returned or with fines) - Teachers are exempt from fines
export const getFineQueue = async (req, res) => {
  try {
    const now = new Date();
    const testThreshold = new Date(now.getTime() - FINE_QUEUE_TEST_WINDOW_MINUTES * 60 * 1000);

    // Testing behavior: include unreturned borrows older than the test window.
    // IMPORTANT: Exclude teachers from fine queue (only students pay fines)
    const overdue = await Borrow.find({
      returned: false,
      borrowedAt: { $lt: testThreshold },
      inventoryType: { $ne: "Ebooks" },
      borrowerType: "student", // Only students pay fines, not teachers
    })
      .populate("student", "fullName studentNumber")
      .populate("teacher", "fullName teacherNumber")
      .sort({ dueDate: 1 });
    
    // Populate inventory items and calculate fines
    const result = await Promise.all(overdue.map(async (b) => {
      const borrowObj = b.toObject();
      
      // Determine borrower based on borrowerType (should always be student now)
      const borrower = b.borrowerType === "teacher" ? b.teacher : b.student;
      const borrowerName = borrower?.fullName || (b.borrowerType === "teacher" ? "Unknown Teacher" : "Unknown Student");
      const borrowerNumber = borrower?.[b.borrowerType === "teacher" ? "teacherNumber" : "studentNumber"] || "N/A";
      
      // Populate inventory item
      let bookTitle = 'Unknown Book';
      if (b.inventoryType && b.inventoryItem) {
        try {
          const model = getBorrowInventoryModel(b.inventoryType);
          const inventoryItem = await model.findById(b.inventoryItem);
          if (inventoryItem) {
            bookTitle = inventoryItem["Book Title"] || inventoryItem.title || 'Unknown Book';
          }
        } catch (error) {
          console.log("Failed to populate inventory item:", error.message);
        }
      }
      
      // Calculate fine using 3-day intervals for students
      let overdueMinutes = 0;
      let fineAmount = 0;
      const fineStartTime = new Date(b.borrowedAt.getTime() + FINE_QUEUE_TEST_WINDOW_MINUTES * 60 * 1000);

      if (now > fineStartTime) {
        const elapsedMs = now - fineStartTime;
        overdueMinutes = Math.ceil(elapsedMs / (1000 * 60));
        const intervalMs = FINE_TEST_INTERVAL_MINUTES * 60 * 1000;
        const completedIntervals = Math.floor(elapsedMs / intervalMs);
        fineAmount = completedIntervals * FINE_TEST_AMOUNT_PER_INTERVAL;
      }
      
      return {
        student: {
          _id: borrower?._id,
          fullName: borrowerName,
          [b.borrowerType === "teacher" ? "teacherNumber" : "studentNumber"]: borrowerNumber
        },
        book: { name: bookTitle },
        overdueDays: overdueMinutes,
        overdueMinutes,
        fineAmount,
        fineStartAt: fineStartTime,
        fineIntervalMinutes: FINE_TEST_INTERVAL_MINUTES,
        fineAmountPerInterval: FINE_TEST_AMOUNT_PER_INTERVAL,
        borrowerType: b.borrowerType,
        borrowId: b._id
      };
    }));
    
    res.json(result);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

// Get student's borrowed books (by studentNumber)
export const getStudentBorrowedBooks = async (req, res) => {
  try {
    const { studentNumber } = req.params;
    const student = await Student.findOne({ studentNumber: studentNumber });
    if (!student) return res.status(404).json({ message: "Student not found" });

    const records = await Borrow.find({ student: student._id, returned: false })
      .sort({ borrowedAt: -1 });

    // Populate inventory items manually
    const populatedRecords = await Promise.all(records.map(async (record) => {
      const recordObj = record.toObject();
      
      if (record.inventoryType && record.inventoryItem) {
        try {
          const model = getBorrowInventoryModel(record.inventoryType);
          const inventoryItem = await model.findById(record.inventoryItem);
          recordObj.inventoryItemData = inventoryItem;
        } catch (error) {
          console.log("Failed to populate inventory item:", error.message);
        }
      }
      
      return recordObj;
    }));

    res.json({ student, records: populatedRecords });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

// Delete all borrow records (dangerous)
export const deleteAllBorrowRecords = async (req, res) => {
  try {
    const result = await Borrow.deleteMany({});
    res.json({ message: `Deleted ${result.deletedCount} borrow records` });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

// Get borrower profile for QR popup (supports both students and teachers)
export const getBorrowerProfile = async (req, res) => {
  try {
    const { studentId, studentNumber, teacherId, teacherNumber, borrowerType } = req.body;
    console.log(" Getting borrower profile:", { studentId, studentNumber, teacherId, teacherNumber, borrowerType });
    
    let borrower = null;
    let actualBorrowerType = borrowerType;
    
    if (teacherId || teacherNumber || borrowerType === "teacher") {
      // Teacher lookup
      if (teacherId) {
        borrower = await Teacher.findById(teacherId);
      } else if (teacherNumber) {
        borrower = await Teacher.findOne({ teacherNumber });
      }
      actualBorrowerType = "teacher";
      console.log(" Looking up teacher:", { teacherId, teacherNumber });
    } else {
      // Student lookup
      if (studentId) {
        borrower = await Student.findById(studentId);
      } else if (studentNumber) {
        borrower = await Student.findOne({ studentNumber });
      }
      actualBorrowerType = "student";
      console.log(" Looking up student:", { studentId, studentNumber });
    }
    
    if (!borrower) {
      return res.status(404).json({ 
        message: actualBorrowerType === "teacher" ? "Teacher not found" : "Student not found" 
      });
    }

    // Get all borrowed books (not returned)
    const borrowQuery = actualBorrowerType === "teacher" 
      ? { teacher: borrower._id, returned: false }
      : { student: borrower._id, returned: false };
    
    const borrowedBooks = await Borrow.find(borrowQuery);
    
    console.log(" Found borrowed books:", borrowedBooks.length);
    console.log(" Borrowed books details:", borrowedBooks.map(b => ({
      id: b._id,
      inventoryItem: b.inventoryItem,
      inventoryType: b.inventoryType,
      returned: b.returned
    })));

    // Calculate fines and populate inventory items
    const now = new Date();
    let totalFine = 0;
    const borrowsWithFines = await Promise.all(borrowedBooks.map(async (borrow) => {
      const borrowObj = borrow.toObject();
      
      // Populate inventory item
      if (borrow.inventoryType && borrow.inventoryItem) {
        try {
          const model = getBorrowInventoryModel(borrow.inventoryType);
          const inventoryItem = await model.findById(borrow.inventoryItem);
          borrowObj.inventoryItemData = inventoryItem;
        } catch (error) {
          console.log("Failed to populate inventory item:", error.message);
        }
      }
      
      // Get book title with comprehensive fallbacks for all inventory types
      let bookTitle = borrow.bookTitle; // From stored field if available
      
      // Check if stored title looks like an auto-generated identifier (e.g., "LC No: 1")
      // If so, try to get the real book title from inventory data
      const isAutoIdentifier = bookTitle && (
        bookTitle.startsWith("LC No:") ||
        bookTitle.startsWith("BH No:") ||
        bookTitle.startsWith("Accession:") ||
        bookTitle.startsWith("E-book Accession:")
      );
      
      if (!bookTitle || isAutoIdentifier) {
        if (borrowObj.inventoryItemData) {
          // Try all common title field names
          const realTitle = borrowObj.inventoryItemData["Book Title"] ||
                          borrowObj.inventoryItemData.bookTitle ||
                          borrowObj.inventoryItemData.booktitle ||
                          borrowObj.inventoryItemData.title ||
                          borrowObj.inventoryItemData.name ||
                          borrowObj.inventoryItemData.Title;
          
          if (realTitle && realTitle.trim() !== "") {
            bookTitle = realTitle;
          } else if (!bookTitle) {
            bookTitle = "Untitled Book";
          }
          // else keep the auto-identifier if no real title was found
        } else {
          bookTitle = bookTitle || "Unknown Book";
        }
      }
      
      // If still no title, check if it's genuinely empty or undefined
      if (!bookTitle || (typeof bookTitle === 'string' && bookTitle.trim() === "")) {
        if (borrowObj.inventoryItemData) {
          // Log for debugging
          console.log(" Book title not found for borrow:", {
            borrowId: borrow._id,
            inventoryType: borrow.inventoryType,
            inventoryFields: Object.keys(borrowObj.inventoryItemData)
          });
          
          bookTitle = "Untitled Book";
        } else {
          bookTitle = "Unknown Book";
        }
      }
      
      borrowObj.bookTitle = bookTitle;
      
      // Get book author with comprehensive fallbacks - including Library Collection special handling
      let bookAuthor = borrow.bookAuthor; // From stored field if available
      
      // If author is "Unknown Author", try to get better info from inventory data
      if (!bookAuthor || bookAuthor === "Unknown Author") {
        if (borrowObj.inventoryItemData) {
          // Try standard author fields first
          bookAuthor = borrowObj.inventoryItemData.Author || 
                      borrowObj.inventoryItemData.author;
          
          // Special handling for Library Collection items without author
          if ((!bookAuthor || bookAuthor.trim() === "") && borrow.inventoryType === "LibraryCollection") {
            // Use Course Name, Gen Ed, or Collection Type as author substitute
            bookAuthor = borrowObj.inventoryItemData["Course Name"] || 
                        borrowObj.inventoryItemData["Gen Ed Prof Ed"] || 
                        borrowObj.inventoryItemData["Collection Type"] || 
                        "Course Material";
          }
        }
      }
      
      borrowObj.bookAuthor = bookAuthor || "Unknown Author";
      
      // Calculate fine using 3-day intervals (matching FineQueue calculation)
      // NOTE: Only students pay fines, teachers are exempt
      let fine = 0;
      if (borrow.inventoryType !== "Ebooks" && borrow.borrowedAt && actualBorrowerType === "student") {
        const fineStartTime = new Date(borrow.borrowedAt.getTime() + FINE_QUEUE_TEST_WINDOW_MINUTES * 60 * 1000);
        
        if (now > fineStartTime) {
          const elapsedMs = now - fineStartTime;
          const intervalMs = FINE_TEST_INTERVAL_MINUTES * 60 * 1000;
          const completedIntervals = Math.floor(elapsedMs / intervalMs);
          fine = completedIntervals * FINE_TEST_AMOUNT_PER_INTERVAL;
        }
      }
      // Teachers never pay fines
      if (actualBorrowerType === "teacher") {
        fine = 0;
      }
      totalFine += fine;
      
      return {
        ...borrowObj,
        fine,
        fineStartAt: borrow.borrowedAt ? new Date(borrow.borrowedAt.getTime() + FINE_QUEUE_TEST_WINDOW_MINUTES * 60 * 1000) : null,
        fineIntervalMinutes: FINE_TEST_INTERVAL_MINUTES,
        fineAmountPerInterval: FINE_TEST_AMOUNT_PER_INTERVAL
      };
    }));

    // Return response based on borrower type
    if (actualBorrowerType === "teacher") {
      res.json({
        teacher: borrower,
        borrowedBooks: borrowsWithFines,
        totalFine,
        borrowerType: "teacher"
      });
    } else {
      res.json({
        student: borrower,
        borrowedBooks: borrowsWithFines,
        totalFine,
        borrowerType: "student"
      });
    }
  } catch (err) {
    console.error("Error getting student profile:", err);
    res.status(500).json({ message: err.message });
  }
};

// Borrow or Return inventory item via QR popup (supports both students and teachers)
export const borrowReturnBookByQR = async (req, res) => {
  try {
    let { studentId, teacherId, borrowerType, inventoryItemId, inventoryType, action, bookId } = req.body;
    console.log(" QR Action (Raw):", { studentId, teacherId, borrowerType, inventoryItemId, inventoryType, action, bookId });
    
    // Handle both new inventory format and legacy bookId format
    if (!inventoryItemId && bookId) {
      // Try to parse bookId as JSON (new QR format)
      try {
        const qrData = JSON.parse(bookId);
        if (qrData.type === "inventory") {
          inventoryItemId = qrData.inventoryItemId;
          inventoryType = qrData.inventoryType;
          console.log(" Parsed QR inventory data:", { inventoryItemId, inventoryType });
        } else if (qrData.type === "book") {
          // Legacy book QR format - need to find in inventory
          console.log("  Legacy book QR format detected, searching in inventory...");
          const result = await findInventoryItem({ 
            title: qrData.name, 
            author: qrData.author 
          });
          if (result) {
            inventoryItemId = result.item._id;
            inventoryType = result.type;
            console.log(" Found in inventory:", { inventoryItemId, inventoryType });
          }
        }
      } catch (e) {
        // bookId is not JSON, treat as direct inventory item ID
        inventoryItemId = bookId;
        // Default to ListofBookHoldings if type not specified
        inventoryType = inventoryType || "ListofBookHoldings";
        console.log(" Using direct ID format:", { inventoryItemId, inventoryType });
      }
    }
    
    console.log(" QR Inventory Action (Processed):", { studentId, teacherId, borrowerType, inventoryItemId, inventoryType, action });
    
    // Determine borrower type and validate required fields
    const actualBorrowerType = borrowerType || (teacherId ? "teacher" : "student");
    const borrowerId = teacherId || studentId;
    
    if (!borrowerId || !inventoryItemId || !inventoryType || !action) {
      return res.status(400).json({ message: "borrowerId, inventoryItemId, inventoryType, and action are required" });
    }

    // Find borrower (student or teacher)
    let borrower = null;
    if (actualBorrowerType === "teacher") {
      borrower = await Teacher.findById(borrowerId);
      if (!borrower) {
        return res.status(404).json({ message: "Teacher not found" });
      }
    } else {
      borrower = await Student.findById(borrowerId);
      if (!borrower) {
        return res.status(404).json({ message: "Student not found" });
      }
    }

    // Find inventory item
    let inventoryItem = null;
    try {
      const model = getBorrowInventoryModel(inventoryType);
      inventoryItem = await model.findById(inventoryItemId);
    } catch (error) {
      return res.status(400).json({ message: `Invalid inventory type: ${inventoryType}` });
    }

    if (!inventoryItem) {
      return res.status(404).json({ message: "Inventory item not found" });
    }

    console.log("Found inventory item:", { 
      id: inventoryItem._id, 
      type: inventoryType, 
      title: inventoryItem.booktitle || inventoryItem["Book Title"] || "Unknown Title",
      fullItem: inventoryItem
    });

    if (action === "borrow") {
      // Check if borrower already borrowed this inventory item
      const borrowQuery = actualBorrowerType === "teacher"
        ? { teacher: borrower._id, inventoryItem: inventoryItem._id, inventoryType: inventoryType, returned: false }
        : { student: borrower._id, inventoryItem: inventoryItem._id, inventoryType: inventoryType, returned: false };
      
      const existingBorrow = await Borrow.findOne(borrowQuery);
      
      if (existingBorrow) {
        const itemTitle = inventoryItem["Book Title"] || inventoryItem.title || inventoryItem.name || "Unknown Item";
        return res.status(409).json({ 
          message: "This Book is already borrowed, Please select another book",
          type: "duplicate_borrow",
          bookName: itemTitle,
          borrowerName: borrower.fullName,
          borrowerType: actualBorrowerType
        });
      }

      if (inventoryType !== "Ebooks") {
        // Check available copies for physical collections only.
        const currentlyBorrowedCount = await Borrow.countDocuments({
          inventoryItem: inventoryItem._id,
          inventoryType: inventoryType,
          returned: false
        });

        // Determine total copies for this inventory type
        let totalCopies = 1; // Default to 1 copy

        if (inventoryType === "ListofBookHoldings") {
          // Book Holdings uses "Volumes" field (stored as string, needs conversion)
          const volumesStr = inventoryItem.Volumes || "1";
          totalCopies = parseInt(volumesStr) || 1;
        } else if (inventoryType === "LibraryCollection") {
          // Library Collection uses "No of Book Copies" field (stored as string)
          const copiesStr = inventoryItem["No of Book Copies"] || "1";
          totalCopies = parseInt(copiesStr) || 1;
        }
        // Master List defaults to 1 copy

        const availableCopies = totalCopies - currentlyBorrowedCount;

        console.log(" Copy availability check:", {
          inventoryType,
          totalCopies,
          currentlyBorrowed: currentlyBorrowedCount,
          available: availableCopies
        });

        if (availableCopies <= 0) {
          const bookTitle = inventoryItem["Book Title"] || inventoryItem.booktitle || inventoryItem.title || "Unknown Book";
          return res.status(400).json({
            message: `All ${totalCopies} ${totalCopies === 1 ? 'copy' : 'copies'} of this book ${totalCopies === 1 ? 'is' : 'are'} currently borrowed. Please select a different book or wait for it to be returned.`,
            bookName: bookTitle,
            totalCopies: totalCopies,
            borrowedCopies: currentlyBorrowedCount,
            availableCopies: 0,
            type: "out_of_stock"
          });
        }
      }

      // 🔒 NEW: Cross-category borrowing protection
      // Check if the same book (by title + author) is borrowed in ANY other category
      const bookTitle = inventoryItem["Book Title"] || inventoryItem.title || inventoryItem.name || "Unknown Book";
      const bookAuthor = inventoryItem.Author || inventoryItem.author || "Unknown Author";
      
      if (inventoryType !== "Ebooks") {
        const crossCategoryCheck = await checkBookBorrowedAcrossCategories(bookTitle, bookAuthor, {
          currentInventoryType: inventoryType,
          excludeInventoryItemId: inventoryItem._id,
          excludeInventoryType: inventoryType,
        });

        if (crossCategoryCheck.isBorrowed) {
          console.log(` Cross-category borrow prevention: Book "${bookTitle}" is already borrowed from ${crossCategoryCheck.borrowedFrom}`);
          return res.status(400).json({
            message: `⚠️ This book is currently borrowed from another category (${crossCategoryCheck.borrowedFrom}). The same physical book exists in multiple categories and can only be borrowed once at a time. Please select a different book or wait for it to be returned.`,
            bookName: bookTitle,
            borrowedFrom: crossCategoryCheck.borrowedFrom,
            currentCategory: inventoryType,
            type: "cross_category_borrowed"
          });
        }
      }

      // Create borrow record
      const borrowedAt = new Date();
      const loanDays = inventoryType === "Ebooks" ? EBOOK_LOAN_DAYS : LOAN_DAYS;
      const dueDate = new Date(borrowedAt);
      dueDate.setDate(dueDate.getDate() + loanDays);

      // Store book details for faster access - try multiple field name variations
      let storedBookTitle = inventoryItem["Book Title"] || 
                           inventoryItem.bookTitle ||
                           inventoryItem.booktitle || 
                           inventoryItem.title ||
                           inventoryItem.name ||
                           inventoryItem.Title;
      let storedBookAuthor = inventoryItem.Author || 
                            inventoryItem.author;
      
      // Special handling for Library Collection items without author
      if ((!storedBookAuthor || storedBookAuthor.trim() === "") && inventoryType === "LibraryCollection") {
        // Use Course Name, Gen Ed, or Collection Type as author substitute
        storedBookAuthor = inventoryItem["Course Name"] || 
                          inventoryItem["Gen Ed Prof Ed"] || 
                          inventoryItem["Collection Type"] || 
                          "Course Material";
      }
      
      // If no title found, use "Untitled Book" instead of identifier fields  
      if (!storedBookTitle || (typeof storedBookTitle === 'string' && storedBookTitle.trim() === "")) {
        storedBookTitle = "Untitled Book";
        console.log(" Warning: Book has no title in QR borrow. Using 'Untitled Book' for:", {
          inventoryItemId: inventoryItem._id,
          inventoryType: inventoryType
        });
      }
      
      const borrowData = {
        inventoryItem: inventoryItem._id,
        inventoryType: inventoryType,
        borrowedAt,
        dueDate,
        method: "qr",
        borrowerType: actualBorrowerType,
        bookTitle: storedBookTitle,
        bookAuthor: storedBookAuthor || "Unknown Author",
      };

      const ebookAccess = buildEbookAccessPayload(inventoryType, inventoryItem, borrowedAt);
      if (ebookAccess?.hasAccessLink) {
        borrowData.ebookAccessToken = ebookAccess.accessToken;
        borrowData.ebookSourceLink = ebookAccess.sourceLink;
        borrowData.ebookAccessExpiresAt = ebookAccess.expiresAt;
        borrowData.ebookAccessRevokedAt = null;
      }
      
      // Add borrower reference based on type
      if (actualBorrowerType === "teacher") {
        borrowData.teacher = borrower._id;
      } else {
        borrowData.student = borrower._id;
      }
      
      const borrow = new Borrow(borrowData);

      await borrow.save();
      console.log(" Borrow record saved:", {
        borrowId: borrow._id,
        studentId: borrow.student,
        inventoryItem: borrow.inventoryItem,
        inventoryType: borrow.inventoryType,
        returned: borrow.returned
      });
      
      // Send email notification for QR borrowing
      const borrowerEmail = borrower.contacts?.email || borrower.email;
      if (borrowerEmail) {
        try {
          const bookTitle = inventoryItem["Book Title"] || inventoryItem.booktitle || inventoryItem.title || "Unknown Book";
          const bookAuthor = inventoryItem.Author || inventoryItem.author || "Unknown Author";
          
          await sendBorrowConfirmation(
            borrowerEmail,
            borrower.fullName,
            bookTitle,
            bookAuthor,
            dueDate,
            ebookAccess?.hasAccessLink
              ? {
                  ebookAccessUrl: ebookAccess.accessUrl,
                  ebookAccessExpiresAt: ebookAccess.expiresAt,
                }
              : {}
          );
          console.log(` QR Borrow confirmation email sent to ${borrowerEmail}`);
        } catch (emailError) {
          console.error(' Failed to send QR borrow confirmation email:', emailError);
          // Don't fail the borrowing process if email fails
        }
      }

      // Send SMS confirmation if mobile number is available
      const borrowerMobile = borrower.contacts?.mobile;
      if (borrowerMobile) {
        try {
          const bookTitle = inventoryItem["Book Title"] || inventoryItem.booktitle || inventoryItem.title || "Unknown Book";
          const bookAuthor = inventoryItem.Author || inventoryItem.author || "Unknown Author";

          await sendBorrowConfirmationSMS(
            borrowerMobile,
            borrower.fullName,
            bookTitle,
            bookAuthor,
            dueDate
          );
          console.log(` QR Borrow confirmation SMS sent to ${borrowerMobile}`);
        } catch (smsError) {
          console.error(' Failed to send QR borrow confirmation SMS:', smsError);
          // Don't fail the borrowing process if SMS fails
        }
      }

      // No volume decrement needed - each book is limited to 1 borrower at a time

      // Populate the response based on borrower type
      let populated;
      if (actualBorrowerType === "teacher") {
        populated = await Borrow.findById(borrow._id)
          .populate("teacher", "fullName teachingLevel");
      } else {
        populated = await Borrow.findById(borrow._id)
          .populate("student", "fullName studentNumber");
      }
      
      const responseObj = populated.toObject();
      responseObj.inventoryItemData = inventoryItem;

      res.status(201).json({ message: "Item borrowed successfully", borrow: responseObj });

    } else if (action === "return") {
      // Find the active borrow record for this borrower and inventory item
      const returnQuery = actualBorrowerType === "teacher"
        ? { teacher: borrower._id, inventoryItem: inventoryItem._id, inventoryType: inventoryType, returned: false }
        : { student: borrower._id, inventoryItem: inventoryItem._id, inventoryType: inventoryType, returned: false };
      
      const borrow = await Borrow.findOne(returnQuery);

      if (!borrow) {
        return res.status(404).json({ 
          message: "Active borrow record not found for this item" 
        });
      }

      // Return the item
      const now = new Date();
      borrow.returned = true;
      borrow.returnedAt = now;
      if (borrow.inventoryType === "Ebooks") {
        borrow.ebookAccessRevokedAt = now;
      }

      // Calculate fine and return status
      let fine = 0;
      let returnStatus = 'on-time';
      let daysDiff = 0;

      if (borrow.inventoryType !== "Ebooks" && borrow.dueDate) {
        const dueDate = new Date(borrow.dueDate);
        const timeDiff = now - dueDate;
        daysDiff = Math.ceil(timeDiff / (1000 * 60 * 60 * 24));

        if (timeDiff > 0) {
          // Late return
          returnStatus = 'late';
          fine = daysDiff * FINE_PER_DAY;
        } else if (timeDiff < -86400000) { // More than 1 day early
          // Early return
          returnStatus = 'early';
          daysDiff = Math.abs(daysDiff); // Make positive for display
        }
        // else: on-time (within 1 day of due date)
      }

      borrow.fineCalculated = fine;
      borrow.finePaid = 0;

      await borrow.save();

      // No volume increment needed - availability is tracked by borrow records only

      // Send return confirmation email
      const borrowerEmail = borrower.contacts?.email || borrower.email;
      if (borrowerEmail) {
        try {
          const bookTitle = inventoryItem["Book Title"] || inventoryItem.booktitle || inventoryItem.title || "Unknown Book";
          const bookAuthor = inventoryItem.Author || inventoryItem.author || "Unknown Author";
          
          await sendReturnConfirmation(
            borrowerEmail,
            borrower.fullName,
            bookTitle,
            bookAuthor,
            returnStatus,
            daysDiff,
            fine
          );
          console.log(` QR Return confirmation email sent to ${borrowerEmail}`);
        } catch (emailError) {
          console.error(' Failed to send QR return confirmation email:', emailError);
          // Don't fail the return process if email fails
        }
      }

      const responseObj = borrow.toObject();
      responseObj.inventoryItemData = inventoryItem;

      res.json({ message: "Item returned successfully", borrow: responseObj, fine, returnStatus });
    } else {
      res.status(400).json({ message: "Invalid action. Use 'borrow' or 'return'" });
    }
  } catch (err) {
    console.error("Error in borrowReturnBookByQR:", err);
    res.status(500).json({ message: err.message });
  }
};

export const accessEbookByToken = async (req, res) => {
  try {
    const { token } = req.params;

    if (!token) {
      return res.status(400).json({ message: "Access token is required" });
    }

    const borrow = await Borrow.findOne({
      ebookAccessToken: token,
      inventoryType: "Ebooks",
    });

    if (!borrow) {
      return res.status(404).json({ message: "Invalid or unknown e-book access link" });
    }

    const now = new Date();

    if (borrow.returned || borrow.ebookAccessRevokedAt) {
      return res.status(403).json({ message: "This e-book access link has been revoked" });
    }

    if (!borrow.ebookAccessExpiresAt || now > borrow.ebookAccessExpiresAt) {
      return res.status(403).json({ message: "This e-book access link has expired" });
    }

    const ebookItem = await Ebooks.findById(borrow.inventoryItem).lean();
    const sourceLink = borrow.ebookSourceLink || getEbookDriveLink(ebookItem);

    if (!sourceLink) {
      return res.status(404).json({ message: "No Google Drive link is set for this e-book" });
    }

    return res.redirect(sourceLink);
  } catch (err) {
    console.error("Error in accessEbookByToken:", err);
    return res.status(500).json({ message: err.message });
  }
};

// Pay student fine
export const payStudentFine = async (req, res) => {
  try {
    const { studentId } = req.body;
    console.log(" Paying fine for student:", studentId);
    
    if (!studentId) {
      return res.status(400).json({ message: "studentId is required" });
    }

    const student = await Student.findById(studentId);
    if (!student) {
      return res.status(404).json({ message: "Student not found" });
    }

    // Mark all unpaid fines as paid for this student
    // Find all unreturned books with fines and mark them as paid
    const result = await Borrow.updateMany(
      { 
        student: student._id,
        returned: false,
        fineCalculated: { $gt: 0 }
      },
      { 
        $set: { 
          finePaid: new Date().getTime(), // Mark current timestamp as paid
          fine: 0 // Reset current fine to 0
        } 
      }
    );

    console.log(` Updated ${result.modifiedCount} borrow records - fines marked as paid`);
    res.json({ 
      message: "All fines marked as paid",
      modifiedCount: result.modifiedCount 
    });
  } catch (err) {
    console.error("Error paying fine:", err);
    res.status(500).json({ message: err.message });
  }
};

// Get borrowed books count (for dashboard)
export const getBorrowedCount = async (req, res) => {
  try {
    const count = await Borrow.countDocuments({ returned: false });
    res.json({ count });
  } catch (err) {
    console.error("Error getting borrowed count:", err);
    res.status(500).json({ message: err.message });
  }
};

// Get borrowed books list (for borrowed books report)
export const getBorrowedList = async (req, res) => {
  try {
    const borrows = await Borrow.find({ returned: false })
      .populate("student", "fullName year")
      .populate("teacher", "fullName teachingLevel")
      .sort({ borrowedAt: -1 });

    // Manually populate inventory items based on inventoryType
    const populatedBorrows = await Promise.all(
      borrows.map(async (borrow) => {
        const borrowObj = borrow.toObject();

        if (borrow.inventoryType && borrow.inventoryItem) {
          try {
            const model = getBorrowInventoryModel(borrow.inventoryType);
            const inventoryItem = await model.findById(borrow.inventoryItem);
            borrowObj.inventoryItem = inventoryItem;
          } catch (error) {
            console.log("Failed to populate inventory item:", error.message);
            borrowObj.inventoryItem = null;
          }
        }

        return borrowObj;
      })
    );

    // Format the response to include book details
    const formattedList = populatedBorrows.map(borrow => {
      const borrowerName = borrow.borrowerType === "teacher"
        ? borrow.teacher?.fullName
        : borrow.student?.fullName;

      const borrowerLevel = borrow.borrowerType === "teacher"
        ? borrow.teacher?.teachingLevel
        : borrow.student?.year;

      // Get book title from borrow record first (for newer records), then from inventory item
      let bookTitle = borrow.bookTitle;
      let bookAuthor = borrow.bookAuthor;
      
      if (!bookTitle && borrow.inventoryItem) {
        bookTitle = borrow.inventoryItem["Book Title"] ||
                   borrow.inventoryItem.booktitle ||
                   borrow.inventoryItem.title;
      }
      
      if (!bookAuthor && borrow.inventoryItem) {
        bookAuthor = borrow.inventoryItem.Author ||
                    borrow.inventoryItem.author;
      }
      
      // If still no title, try to create a meaningful identifier
      if (!bookTitle || bookTitle.trim() === "") {
        if (borrow.inventoryItem) {
          // Try different identifier fields based on inventory type
          switch (borrow.inventoryType) {
            case "MasterList":
              bookTitle = borrow.inventoryItem["Accession Number"] 
                ? `Accession: ${borrow.inventoryItem["Accession Number"]}` 
                : "Unknown Book";
              break;
            case "LibraryCollection":
              bookTitle = borrow.inventoryItem["No"] 
                ? `LC No: ${borrow.inventoryItem["No"]}` 
                : "Unknown Book";
              break;
            case "ListofBookHoldings":
              bookTitle = borrow.inventoryItem["No"] 
                ? `BH No: ${borrow.inventoryItem["No"]}` 
                : "Unknown Book";
              break;
            case "Ebooks":
              bookTitle = borrow.inventoryItem["Accession Number"] 
                ? `E-book Accession: ${borrow.inventoryItem["Accession Number"]}` 
                : "Unknown E-book";
              break;
            default:
              bookTitle = "Unknown Book";
          }
        } else {
          bookTitle = "Unknown Book";
        }
      }
      
      // Final fallback for author
      bookAuthor = bookAuthor || "Unknown Author";

      return {
        _id: borrow._id,
        bookTitle,
        studentName: borrowerName,
        borrowerName,
        yearOrGrade: borrowerLevel,
        borrowerLevel,
        borrowerType: borrow.borrowerType,
        dateBorrowed: borrow.borrowedAt,
        borrowedAt: borrow.borrowedAt,
        dueDate: borrow.dueDate,
        inventoryType: borrow.inventoryType,
        inventoryItemData: borrow.inventoryItem
      };
    });

    res.json(formattedList);
  } catch (err) {
    console.error("Error getting borrowed list:", err);
    res.status(500).json({ message: err.message });
  }
};
