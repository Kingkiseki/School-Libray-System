// backend/services/dailyNotificationService.js
import cron from 'node-cron';
import { Borrow, Student } from '../models/index.js';
import { sendDueDateReminder } from './emailService.js';
import { findById } from '../models/index.js';

// Get inventory item details
const getInventoryItemDetails = async (inventoryType, inventoryItemId) => {
  try {
    const typeMap = {
      'ListofBookHoldings': 'bookholdings',
      'MasterList': 'masterlist',
      'Ebooks': 'ebooks',
      'LibraryCollection': 'librarycollection'
    };
    const serviceType = typeMap[inventoryType] || inventoryType.toLowerCase();
    const item = await findById(serviceType, inventoryItemId);

    return {
      title: item?.["Book Title"] || item?.booktitle || item?.title || "Unknown Book",
      author: item?.Author || item?.author || "Unknown Author"
    };
  } catch (error) {
    console.error('Error fetching inventory item details:', error);
    return {
      title: "Unknown Book",
      author: "Unknown Author"
    };
  }
};

// Send reminders for books due tomorrow
export const sendDueTomorrowReminders = async () => {
  try {
    console.log(' Sending due tomorrow reminders...');

    const currentDate = new Date();
    const today = new Date(currentDate.getFullYear(), currentDate.getMonth(), currentDate.getDate());
    const tomorrow = new Date(today);
    tomorrow.setDate(today.getDate() + 1);

    // Find all unreturned books due tomorrow
    const booksDueTomorrow = await Borrow.find({
      returned: false,
      dueDate: {
        $gte: tomorrow,
        $lt: new Date(tomorrow.getTime() + 24 * 60 * 60 * 1000)
      }
    }).populate('student', 'fullName email');

    console.log(` Found ${booksDueTomorrow.length} books due tomorrow`);

    for (const borrowRecord of booksDueTomorrow) {
      try {
        if (!borrowRecord.student || !borrowRecord.student.email) {
          console.warn(` No email for student: ${borrowRecord.student?.fullName || 'Unknown'}`);
          continue;
        }

        // Check if we already sent a reminder for this book
        const lastReminder = borrowRecord.lastDueReminderSent;
        const shouldSendReminder = !lastReminder ||
          (currentDate.toDateString() !== lastReminder.toDateString());

        if (!shouldSendReminder) {
          console.log(` Reminder already sent today for "${borrowRecord.student.fullName}"`);
          continue;
        }

        // Get book details
        const bookDetails = await getInventoryItemDetails(
          borrowRecord.inventoryType,
          borrowRecord.inventoryItem
        );

        // Send due date reminder
        const emailResult = await sendDueDateReminder(
          borrowRecord.student.email,
          borrowRecord.student.fullName,
          bookDetails.title,
          bookDetails.author,
          borrowRecord.dueDate
        );

        if (emailResult.success) {
          // Update last reminder sent date
          borrowRecord.lastDueReminderSent = currentDate;
          await borrowRecord.save();
          console.log(` Due tomorrow reminder sent to ${borrowRecord.student.fullName} for "${bookDetails.title}"`);
        } else {
          console.error(` Failed to send reminder to ${borrowRecord.student.email}:`, emailResult.error);
        }

      } catch (error) {
        console.error(` Error processing reminder for borrow record ${borrowRecord._id}:`, error);
      }
    }

    console.log(' Due tomorrow reminders completed');
  } catch (error) {
    console.error(' Error in due tomorrow reminders:', error);
  }
};

// Start the scheduled job (runs daily at 8 AM)
export const startDueTomorrowReminderScheduler = () => {
  console.log(' Starting due tomorrow reminder scheduler...');

  // Schedule to run every day at 8:00 AM
  cron.schedule('0 8 * * *', sendDueTomorrowReminders, {
    scheduled: true,
    timezone: "Asia/Manila"
  });

  // For testing purposes, also run every 2 hours during development
  // Remove this in production
  if (process.env.NODE_ENV !== 'production') {
    console.log(' Development mode: Running due tomorrow reminders every 2 hours');
    cron.schedule('0 */2 * * *', sendDueTomorrowReminders);
  }

  console.log(' Due tomorrow reminder scheduler started successfully');
};

// Manual trigger for testing
export const triggerDueTomorrowReminders = async () => {
  console.log(' Manual due tomorrow reminders triggered');
  await sendDueTomorrowReminders();
};

export default {
  sendDueTomorrowReminders,
  startDueTomorrowReminderScheduler,
  triggerDueTomorrowReminders
};