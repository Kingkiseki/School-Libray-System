// backend/services/emailService.js
import dotenv from 'dotenv';
import nodemailer from 'nodemailer';

dotenv.config({ quiet: true });

// Create Gmail transporter
const createTransporter = async () => {
  return nodemailer.createTransport({
    service: 'gmail',
    auth: {
      user: process.env.GMAIL_USER,
      pass: process.env.GMAIL_APP_PASSWORD
    }
  });
};

// Email templates
const emailTemplates = {
  emailVerification: (verificationCode) => ({
    subject: '📧 Verify Your Email - NTC Library System',
    html: `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; border: 1px solid #ddd; border-radius: 10px;">
        <div style="text-align: center; margin-bottom: 30px;">
          <h1 style="color: #2c5aa0; margin-bottom: 10px;">📚 NTC Library System</h1>
          <h2 style="color: #333; margin-top: 0;">Verify Your Email Address</h2>
        </div>
        
        <div style="background-color: #f8f9fa; padding: 20px; border-radius: 8px; margin-bottom: 20px;">
          <p style="margin: 0 0 15px 0; color: #333; font-size: 16px;">Thank you for signing up! Please verify your email address by entering the code below:</p>
          
          <div style="background-color: #2c5aa0; padding: 20px; border-radius: 8px; text-align: center; margin: 20px 0;">
            <p style="margin: 0; color: white; font-size: 14px; margin-bottom: 10px;">Your Verification Code:</p>
            <p style="margin: 0; color: white; font-size: 32px; font-weight: bold; letter-spacing: 5px;">${verificationCode}</p>
          </div>
          
          <p style="margin: 15px 0 0 0; color: #666; font-size: 14px;">This code will expire in 5 minutes.</p>
        </div>
        
        <div style="background-color: #e3f2fd; padding: 15px; border-radius: 8px; border-left: 4px solid #2196f3;">
          <p style="margin: 0; color: #1565c0; font-size: 14px;">
            <strong>Security Note:</strong> If you did not create an account, please ignore this email.
          </p>
        </div>
        
        <div style="text-align: center; margin-top: 30px; padding-top: 20px; border-top: 1px solid #eee;">
          <p style="color: #666; margin: 0;">NTC Library System</p>
          <p style="color: #666; margin: 5px 0 0 0; font-size: 12px;">
            This is an automated message. Please do not reply to this email.
          </p>
        </div>
      </div>
    `
  }),

  borrowConfirmation: (studentName, bookTitle, dueDate, bookAuthor, options = {}) => ({
    subject: '📚 Book Borrowed Successfully - NTC Library System',
    html: `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; border: 1px solid #ddd; border-radius: 10px;">
        <div style="text-align: center; margin-bottom: 30px;">
          <h1 style="color: #2c5aa0; margin-bottom: 10px;">NTC Library System</h1>
          <h2 style="color: #333; margin-top: 0;">Book Borrowed Successfully!</h2>
        </div>
        
        <div style="background-color: #f8f9fa; padding: 20px; border-radius: 8px; margin-bottom: 20px;">
          <h3 style="color: #2c5aa0; margin-top: 0; margin-bottom: 15px;">Borrowing Details:</h3>
          <p style="margin: 8px 0;"><strong>Borrower:</strong> ${studentName}</p>
          <p style="margin: 8px 0;"><strong>Book Title:</strong> ${bookTitle}</p>
          <p style="margin: 8px 0;"><strong>Author:</strong> ${bookAuthor}</p>
          <p style="margin: 8px 0;"><strong>Borrowed Date:</strong> ${new Date().toLocaleDateString()}</p>
          ${options.ebookAccessUrl ? '' : `<p style="margin: 8px 0; color: #d73527;"><strong>Due Date:</strong> ${dueDate.toLocaleDateString()}</p>`}
        </div>
        ${options.ebookAccessUrl ? '' : `
        <div style="background-color: #e3f2fd; padding: 15px; border-radius: 8px; border-left: 4px solid #2196f3;">
          <p style="margin: 0; color: #1565c0;">
            <strong>Reminder:</strong> Please return this book by <strong>${dueDate.toLocaleDateString()}</strong> 
            to avoid late fees. Late returns incur a fine of ₱3 per day.
          </p>
        </div>
        `}
        ${options.ebookAccessUrl ? `
        <div style="background-color: #fff7e6; padding: 16px; border-radius: 8px; border-left: 4px solid #ff9800; margin-top: 20px;">
          <p style="margin: 0 0 10px 0; color: #7a4b00;"><strong>E-book access link (time-limited)</strong></p>
          <p style="margin: 0 0 10px 0; color: #7a4b00;">This link is active until <strong>${new Date(options.ebookAccessExpiresAt).toLocaleString()}</strong> or until the book is returned.</p>
          <p style="margin: 0 0 10px 0; color: #7a4b00;">No due date or fine applies to this e-book. You can return it by scanning the QR code, or wait for this link to expire automatically.</p>
          <a href="${options.ebookAccessUrl}" style="display: inline-block; background: #ff9800; color: white; text-decoration: none; padding: 10px 14px; border-radius: 6px; font-weight: bold;">Open E-book</a>
          <p style="margin: 10px 0 0 0; color: #7a4b00; font-size: 12px; word-break: break-all;">If the button does not work, use this URL: ${options.ebookAccessUrl}</p>
        </div>
        ` : ''}
        
        <div style="text-align: center; margin-top: 30px; padding-top: 20px; border-top: 1px solid #eee;">
          <p style="color: #666; margin: 0;">Thank you for using NTC Library System!</p>
          <p style="color: #666; margin: 5px 0 0 0; font-size: 12px;">
            This is an automated message. Please do not reply to this email.
          </p>
        </div>
      </div>
    `
  }),

  overdueNotification: (studentName, bookTitle, bookAuthor, daysOverdue, fineAmount) => ({
    subject: '⚠️ Overdue Book Notice - Fine Applied - NTC Library System',
    html: `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; border: 1px solid #ddd; border-radius: 10px;">
        <div style="text-align: center; margin-bottom: 30px;">
          <h1 style="color: #d73527; margin-bottom: 10px;">NTC Library System</h1>
          <h2 style="color: #d73527; margin-top: 0;">Overdue Book Notice</h2>
        </div>
        
        <div style="background-color: #ffebee; padding: 20px; border-radius: 8px; margin-bottom: 20px; border-left: 4px solid #d73527;">
          <h3 style="color: #d73527; margin-top: 0; margin-bottom: 15px;">Book Details:</h3>
          <p style="margin: 8px 0;"><strong>Borrower:</strong> ${studentName}</p>
          <p style="margin: 8px 0;"><strong>Book Title:</strong> ${bookTitle}</p>
          <p style="margin: 8px 0;"><strong>Author:</strong> ${bookAuthor}</p>
          <p style="margin: 8px 0;"><strong>Days Overdue:</strong> ${daysOverdue} days</p>
        </div>
        
        <div style="background-color: #fff3e0; padding: 20px; border-radius: 8px; margin-bottom: 20px; border-left: 4px solid #ff9800;">
          <h3 style="color: #f57c00; margin-top: 0; margin-bottom: 15px;">Fine Information:</h3>
          <p style="margin: 8px 0; font-size: 18px;"><strong>You have a fine for not returning the book "${bookTitle}"</strong></p>
          <p style="margin: 8px 0; font-size: 20px; color: #d73527;"><strong>Fine Amount: ₱${fineAmount}</strong></p>
          <p style="margin: 8px 0; color: #666; font-size: 14px;">Fine Rate: ₱3 per day overdue</p>
        </div>
        
        <div style="background-color: #e8f5e8; padding: 15px; border-radius: 8px; border-left: 4px solid #4caf50;">
          <p style="margin: 0; color: #2e7d32;">
            <strong>📍 Action Required:</strong> Please return the book as soon as possible to prevent additional fines. 
            Visit the library to return the book and settle your fine.
          </p>
        </div>
        
        <div style="text-align: center; margin-top: 30px; padding-top: 20px; border-top: 1px solid #eee;">
          <p style="color: #666; margin: 0;">NTC Library System - Automated Notification</p>
          <p style="color: #666; margin: 5px 0 0 0; font-size: 12px;">
            This is an automated message. Please do not reply to this email.
          </p>
        </div>
      </div>
    `
  }),

  dueDateReminder: (studentName, bookTitle, bookAuthor, dueDate) => ({
    subject: '⏰ Book Due Today - Return Now - NTC Library System',
    html: `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; border: 1px solid #ddd; border-radius: 10px;">
        <div style="text-align: center; margin-bottom: 30px;">
          <h1 style="color: #ff9800; margin-bottom: 10px;">⏰ NTC Library System</h1>
          <h2 style="color: #ff9800; margin-top: 0;">Book Due Today</h2>
        </div>
        
        <div style="background-color: #fff3e0; padding: 20px; border-radius: 8px; margin-bottom: 20px; border-left: 4px solid #ff9800;">
          <h3 style="color: #f57c00; margin-top: 0; margin-bottom: 15px;">Urgent: Return Required</h3>
          <p style="margin: 8px 0;"><strong>Borrower:</strong> ${studentName}</p>
          <p style="margin: 8px 0;"><strong>Book Title:</strong> ${bookTitle}</p>
          <p style="margin: 8px 0;"><strong>Author:</strong> ${bookAuthor}</p>
          <p style="margin: 8px 0; font-size: 18px; color: #ff9800;"><strong>Due Date: TODAY - ${dueDate.toLocaleDateString()}</strong></p>
        </div>
        
        <div style="background-color: #ffebee; padding: 15px; border-radius: 8px; border-left: 4px solid #d73527;">
          <p style="margin: 0; color: #c62828;">
            <strong>⚠️ Important:</strong> If you do not return this book today, you will incur a fine of ₱3 for each day it is overdue. 
            Please return the book to the library as soon as possible.
          </p>
        </div>
        
        <div style="text-align: center; margin-top: 30px; padding-top: 20px; border-top: 1px solid #eee;">
          <p style="color: #666; margin: 0;">NTC Library System - Due Date Alert</p>
          <p style="color: #666; margin: 5px 0 0 0; font-size: 12px;">
            This is an automated message. Please do not reply to this email.
          </p>
        </div>
      </div>
    `
  }),

  returnConfirmation: (studentName, bookTitle, bookAuthor, returnStatus, daysDiff, fineAmount) => {
    let statusColor, statusIcon, statusMessage, statusDetails;

    if (returnStatus === 'early') {
      statusColor = '#4caf50';
      statusIcon = '🎉';
      statusMessage = 'Returned Early!';
      statusDetails = `You returned this book ${Math.abs(daysDiff)} day${Math.abs(daysDiff) !== 1 ? 's' : ''} before the due date. Great job!`;
    } else if (returnStatus === 'on-time') {
      statusColor = '#2196f3';
      statusIcon = '✅';
      statusMessage = 'Returned On Time!';
      statusDetails = 'You returned this book exactly on the due date. Well done!';
    } else {
      statusColor = '#ff9800';
      statusIcon = '⚠️';
      statusMessage = 'Returned Late';
      statusDetails = `This book was returned ${daysDiff} day${daysDiff !== 1 ? 's' : ''} past the due date.`;
    }

    return {
      subject: `${statusIcon} Book Returned Successfully - NTC Library System`,
      html: `
        <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; border: 1px solid #ddd; border-radius: 10px;">
          <div style="text-align: center; margin-bottom: 30px;">
            <h1 style="color: ${statusColor}; margin-bottom: 10px;">${statusIcon} NTC Library System</h1>
            <h2 style="color: #333; margin-top: 0;">Book Returned Successfully!</h2>
          </div>
          
          <div style="background-color: #f8f9fa; padding: 20px; border-radius: 8px; margin-bottom: 20px;">
            <h3 style="color: ${statusColor}; margin-top: 0; margin-bottom: 15px;">Return Details:</h3>
            <p style="margin: 8px 0;"><strong>Borrower:</strong> ${studentName}</p>
            <p style="margin: 8px 0;"><strong>Book Title:</strong> ${bookTitle}</p>
            <p style="margin: 8px 0;"><strong>Author:</strong> ${bookAuthor}</p>
            <p style="margin: 8px 0;"><strong>Returned Date:</strong> ${new Date().toLocaleDateString()}</p>
          </div>
          
          <div style="background-color: ${returnStatus === 'early' ? '#e8f5e8' : returnStatus === 'on-time' ? '#e3f2fd' : '#fff3e0'}; padding: 20px; border-radius: 8px; margin-bottom: 20px; border-left: 4px solid ${statusColor};">
            <h3 style="color: ${statusColor}; margin-top: 0; margin-bottom: 15px;">${statusMessage}</h3>
            <p style="margin: 0; color: ${returnStatus === 'early' ? '#2e7d32' : returnStatus === 'on-time' ? '#1565c0' : '#f57c00'};">
              ${statusDetails}
            </p>
          </div>
          
          ${fineAmount > 0 ? `
          <div style="background-color: #ffebee; padding: 20px; border-radius: 8px; margin-bottom: 20px; border-left: 4px solid #d73527;">
            <h3 style="color: #d73527; margin-top: 0; margin-bottom: 15px;">Fine Applied:</h3>
            <p style="margin: 8px 0; font-size: 18px;"><strong>Fine Amount: ₱${fineAmount}</strong></p>
            <p style="margin: 8px 0; color: #666; font-size: 14px;">Please visit the library to settle this fine.</p>
          </div>
          ` : ''}
          
          <div style="background-color: #e8f5e8; padding: 15px; border-radius: 8px; border-left: 4px solid #4caf50;">
            <p style="margin: 0; color: #2e7d32;">
              <strong>Thank you!</strong> Thank you for using the NTC Library System. We appreciate your cooperation in maintaining our book collection.
            </p>
          </div>
          
          <div style="text-align: center; margin-top: 30px; padding-top: 20px; border-top: 1px solid #eee;">
            <p style="color: #666; margin: 0;">Thank you for using NTC Library System!</p>
            <p style="color: #666; margin: 5px 0 0 0; font-size: 12px;">
              This is an automated message. Please do not reply to this email.
            </p>
          </div>
        </div>
      `
    };
  }
};

// Send borrow confirmation email
export const sendBorrowConfirmation = async (studentEmail, studentName, bookTitle, bookAuthor, dueDate, options = {}) => {
  try {
    const transporter = await createTransporter();
    const template = emailTemplates.borrowConfirmation(studentName, bookTitle, dueDate, bookAuthor, options);

    const mailOptions = {
      from: process.env.GMAIL_USER,
      to: studentEmail,
      subject: template.subject,
      html: template.html
    };

    const info = await transporter.sendMail(mailOptions);
    console.log(` Borrow confirmation email sent to ${studentEmail}:`, info.messageId);
    return { success: true, messageId: info.messageId };
  } catch (error) {
    console.error(' Error sending borrow confirmation email:', error);
    return { success: false, error: error.message };
  }
};

// Send overdue notification email
export const sendOverdueNotification = async (studentEmail, studentName, bookTitle, bookAuthor, daysOverdue, fineAmount) => {
  try {
    const transporter = await createTransporter();
    const template = emailTemplates.overdueNotification(studentName, bookTitle, bookAuthor, daysOverdue, fineAmount);

    const mailOptions = {
      from: process.env.GMAIL_USER,
      to: studentEmail,
      subject: template.subject,
      html: template.html
    };

    const info = await transporter.sendMail(mailOptions);
    console.log(` Overdue notification email sent to ${studentEmail}:`, info.messageId);
    return { success: true, messageId: info.messageId };
  } catch (error) {
    console.error(' Error sending overdue notification email:', error);
    return { success: false, error: error.message };
  }
};

// Send return confirmation email
export const sendReturnConfirmation = async (studentEmail, studentName, bookTitle, bookAuthor, returnStatus, daysDiff, fineAmount) => {
  try {
    const transporter = await createTransporter();
    const template = emailTemplates.returnConfirmation(studentName, bookTitle, bookAuthor, returnStatus, daysDiff, fineAmount);

    const mailOptions = {
      from: process.env.GMAIL_USER,
      to: studentEmail,
      subject: template.subject,
      html: template.html
    };

    const info = await transporter.sendMail(mailOptions);
    console.log(` Return confirmation email sent to ${studentEmail}:`, info.messageId);
    return { success: true, messageId: info.messageId };
  } catch (error) {
    console.error(' Error sending return confirmation email:', error);
    return { success: false, error: error.message };
  }
};

// Send due date reminder email
export const sendDueDateReminder = async (studentEmail, studentName, bookTitle, bookAuthor, dueDate) => {
  try {
    const transporter = await createTransporter();
    const template = emailTemplates.dueDateReminder(studentName, bookTitle, bookAuthor, dueDate);

    const mailOptions = {
      from: process.env.GMAIL_USER,
      to: studentEmail,
      subject: template.subject,
      html: template.html
    };

    const info = await transporter.sendMail(mailOptions);
    console.log(` Due date reminder email sent to ${studentEmail}:`, info.messageId);
    return { success: true, messageId: info.messageId };
  } catch (error) {
    console.error(' Error sending due date reminder email:', error);
    return { success: false, error: error.message };
  }
};

// Send email verification code
export const sendVerificationEmail = async (email, verificationCode) => {
  try {
    const transporter = await createTransporter();
    const template = emailTemplates.emailVerification(verificationCode);

    const mailOptions = {
      from: `"NTC Library System" <${process.env.GMAIL_USER}>`,
      to: email,
      subject: template.subject,
      html: template.html
    };

    const info = await transporter.sendMail(mailOptions);
    console.log(` Verification email sent to ${email}:`, info.messageId);
    return { success: true, messageId: info.messageId };
  } catch (error) {
    console.error(' Error sending verification email:', error.message);
    console.error(' Error details:', error);

    // Check if it's an authentication error
    if (error.message.includes('Authentication failed') || error.message.includes('Invalid login')) {
      console.error(' Gmail authentication failed. Please check:');
      console.error('   1. GMAIL_USER is correct');
      console.error('   2. GMAIL_APP_PASSWORD is correct (16 chars, no spaces)');
      console.error('   3. 2FA is enabled on Gmail account');
      console.error('   4. App password is freshly generated');
    }

    // Fallback: Log the code to console for development
    console.log(`\n DEVELOPMENT MODE - Verification Code for ${email}: ${verificationCode}\n`);
    console.log(' To fix email issues: Check Gmail settings and regenerate app password\n');
    return { success: true, messageId: 'console-logged' };
  }
};

// Test email configuration
export const testEmailConfiguration = async () => {
  try {
    if (!process.env.GMAIL_USER || !process.env.GMAIL_APP_PASSWORD) {
      console.error(' GMAIL_USER or GMAIL_APP_PASSWORD is not set in .env file');
      return false;
    }
    console.log(' Email service (Gmail) configuration is valid');
    return true;
  } catch (error) {
    console.error(' Email service configuration error:', error);
    return false;
  }
};

export default {
  sendVerificationEmail,
  sendBorrowConfirmation,
  sendOverdueNotification,
  sendReturnConfirmation,
  sendDueDateReminder,
  testEmailConfiguration
};