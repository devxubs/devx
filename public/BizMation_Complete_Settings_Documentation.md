# BizMation -- Complete Settings Documentation

**Business:** Abaan Care\
**Purpose:** Business management, Order Management, Invoice, Customer,
Employee, Courier, HRM and System Configuration.\
**Documentation language:** বাংলা

> **ব্যবহারের নিয়ম:** প্রতিটি Setting-এর Description দেখে বুঝতে হবে কোন
> কাজের জন্য সেটি ব্যবহার হয়। সব Yes/No অপশন সবার জন্য একইভাবে চালু রাখা
> উচিত নয়। এই ডকুমেন্টটি দেওয়া স্ক্রিনশটের দৃশ্যমান তথ্যের ভিত্তিতে তৈরি। যেসব
> অংশের ভেতরের স্ক্রিনশট দেওয়া হয়নি বা লেখা স্পষ্ট নয়, সেগুলোতে সীমাবদ্ধতা
> উল্লেখ করা হয়েছে।

## সূচিপত্র

1.  General Info
2.  Order Settings
    -   Basic Settings
    -   Stock & Behavior
    -   Employee & Access
    -   Tags & Statuses
    -   Order Statuses
    -   Search & Display
3.  Invoice Settings
4.  Customer Settings
5.  Others Settings
    -   App Settings
    -   Dashboard
    -   HRM Attendance
    -   HRM Payroll Rules
    -   HR Documents
    -   Display Settings
6.  Courier Configuration
7.  Cash Flow Settings
8.  Status Roadmap
9.  Configuration Checklist
10. Settings Configure করার সঠিক Order

------------------------------------------------------------------------

# ১. General Info

**ধরন:** Basic Business Information

এই সেকশনে ব্যবসার পরিচয়, যোগাযোগের তথ্য এবং লোগো সেট করতে হয়।

  -----------------------------------------------------------------------
  Setting Name                        Description / কাজ
  ----------------------------------- -----------------------------------
  Business Name                       ব্যবসা বা প্রতিষ্ঠানের নাম। যেমন:
                                      Abaan Care।

  Business Mobile                     ব্যবসার প্রধান মোবাইল নম্বর।

  Account Alert Number                নতুন ডিভাইসে লগইন, Data Export,
                                      Discount, Website ও Billing Alert
                                      SMS পাওয়ার নম্বর।

  Business Email                      প্রতিষ্ঠানের অফিসিয়াল ইমেইল ঠিকানা।

  Web URL                             প্রতিষ্ঠানের ওয়েবসাইটের ঠিকানা।

  Address                             ব্যবসার ঠিকানা।

  Logo                                প্রতিষ্ঠানের লোগো আপলোড করার অপশন।
  -----------------------------------------------------------------------

**গুরুত্বপূর্ণ:** `*` চিহ্ন দেওয়া ফিল্ডগুলো বাধ্যতামূলক।

------------------------------------------------------------------------

# ২. Order Settings

**ধরন:** Order Management Configuration

Order Settings হলো অর্ডার ম্যানেজমেন্ট সিস্টেমের অন্যতম গুরুত্বপূর্ণ অংশ। এখানে
অর্ডার তৈরি, স্টক, কর্মচারীদের কাজ, অর্ডারের স্ট্যাটাস, রিটার্ন, ক্যানসেল এবং
অর্ডার লিস্ট নিয়ন্ত্রণ করা হয়।

## ২.১ Basic Settings

  -----------------------------------------------------------------------
  Setting Name                        Description
  ----------------------------------- -----------------------------------
  Currency Symbol                     অর্ডার ও হিসাবের টাকায় ব্যবহৃত
                                      Currency Symbol নির্ধারণ করে। যেমন
                                      ৳।

  Default Shipping Charge             নতুন অর্ডারে স্বয়ংক্রিয়ভাবে যে ডেলিভারি
                                      চার্জ যুক্ত হবে।

  Low Stock Alert Qty                 কোনো পণ্যের স্টক কত হলে Low Stock
                                      Alert দেখাবে।

  Redirect After Order Created        অর্ডার তৈরি হওয়ার পর কোন পেজে নিয়ে
                                      যাবে।
  -----------------------------------------------------------------------

**উদাহরণ:**

-   Currency Symbol: ৳
-   Default Shipping Charge: 70
-   Low Stock Alert Qty: 5
-   Redirect After Order Created: Create Order Page

## ২.২ Stock & Behavior

এই অংশে অর্ডারের সঙ্গে পণ্যের স্টক কীভাবে কাজ করবে তা নিয়ন্ত্রণ করা হয়।

  -----------------------------------------------------------------------
  Setting Name                        Description
  ----------------------------------- -----------------------------------
  Stock Out Product can Order         স্টক শেষ হলেও পণ্য অর্ডার করা যাবে কি
                                      না।

  Stock Out can Submit Courier        স্টক শেষ থাকা পণ্য Courier-এ পাঠানো
                                      যাবে কি না।

  Allow Same Item Twice in an Order   একই অর্ডারে একই পণ্য একাধিকবার যোগ
                                      করা যাবে কি না।

  Variation Select on Order           পণ্যের Variation নির্বাচন করার নিয়ম।
                                      Combined অথবা Separate।

  Up-sale Basic                       Upsell হিসাব On Item, On Quantity,
                                      On Amount, On Amount & Quantity
                                      অথবা On Order Items অনুযায়ী নির্ধারণ।

  Return Qty Default Action (Booked)  Booked অর্ডার Return করলে Quantity
                                      কীভাবে পরিবর্তন হবে: Return,
                                      Subtraction অথবা Damage।

  Return Qty Default Action (Not      Courier-এ Booked না হওয়া অর্ডার
  Booked)                             Return হলে Quantity কীভাবে পরিবর্তন
                                      হবে।

  Allow Return Before Booking         Courier-এ পাঠানোর আগেই অর্ডার Return
                                      করা যাবে কি না।

  Unsaved Changes Alert               কোনো পরিবর্তন Save না করে পেজ ছাড়লে
                                      সতর্কবার্তা দেখাবে।

  Status Added At                     Status-এর সময় গণনা কোন পর্যায় থেকে
                                      হবে, সেটি নিয়ন্ত্রণ করে।

  Purchase Quantity Decimal           পণ্যের Purchase Quantity দশমিক আকারে
                                      দেওয়া যাবে কি না।

  Hold Followup Show on Hold List     Hold Followup-গুলো Hold List-এ
                                      দেখাবে কি না।

  Hand Delivery Completed Needs Full  Hand Delivery-তে Completed করার জন্য
  Payment                             সম্পূর্ণ পেমেন্ট প্রয়োজন কি না।

  Make Delivered & Completed on       অর্ডার তৈরি করার সময়ই Delivered ও
  Create                              Completed করা যাবে কি না।

  Auto Generate SKU                   পণ্যের SKU স্বয়ংক্রিয়ভাবে তৈরি হবে কি
                                      না।

  Decrease Stock On                   কোন পর্যায়ে পণ্যের স্টক কমবে। স্ক্রিনশটে
                                      In Courier দেখা যাচ্ছে।
  -----------------------------------------------------------------------

## ২.৩ Employee & Access

কোন কর্মচারী কোন অর্ডার দেখবে, কার কাছে অর্ডার Assign হবে এবং কে অর্ডার
পরিবর্তন করতে পারবে তা নিয়ন্ত্রণ করে।

  -----------------------------------------------------------------------
  Setting Name                        Description
  ----------------------------------- -----------------------------------
  Set Order Employee                  অর্ডারের Employee Assignment কোন
                                      পর্যায়ে হবে।

  New Order Assign To                 নতুন অর্ডার Distribution অথবা Main
                                      Admin-কে Assign হবে।

  Pending Queue                       Pending Queue চালু বা বন্ধ করা।

  Max Assign                          একজন কর্মচারী সর্বোচ্চ কতগুলো অর্ডার
                                      পাবে।

  Queue Assign To                     Queue কোন Employee বা Distribution
                                      System-এ Assign হবে।

  Distribute Main Admin Order         Main Admin-এর অর্ডার কীভাবে
                                      কর্মচারীদের মধ্যে বিতরণ হবে।

  Work Schedule Wise Distribution     কর্মীর Work Schedule অনুযায়ী অর্ডার
                                      Assign হবে কি না।

  Pause on Break                      কর্মচারী Break-এ থাকলে অর্ডার
                                      Assignment বন্ধ হবে কি না।

  When No One on Shift                কোনো কর্মচারী Shift-এ না থাকলে অর্ডার
                                      কোথায় যাবে: To All, Main Admin অথবা
                                      Queue।

  View Not Assigned Orders            কর্মচারীরা Assign না হওয়া অর্ডার
                                      দেখতে পারবে কি না।

  View Everyone's Order (List,        কর্মচারীরা অন্যদের অর্ডার দেখতে পারবে
  Disabled)                           কি না।

  Check Pre Order is Duplicate        Pre Order Duplicate কি না তা যাচাই
                                      করবে।
  -----------------------------------------------------------------------

## ২.৪ Tags & Statuses

এখানে অর্ডারের উৎস, ট্যাগ, Followup এবং Cancel Reason তৈরি ও পরিচালনা করা
হয়।

### A. Order Sources

অর্ডার কোথা থেকে এসেছে তা চিহ্নিত করার জন্য।

স্ক্রিনশটে দেখা যায়:

-   Landing Page
-   Mobile Call
-   Messenger
-   WhatsApp
-   Failed Orders
-   WordPress Website
-   Email
-   Organic Sales
-   অন্যান্য Custom Source

**কাজ:** কোন মাধ্যমে বেশি অর্ডার আসছে তা বোঝা এবং Source অনুযায়ী অর্ডার
ফিল্টার করা।

### B. Order Tag

অর্ডারকে আলাদা করে চিহ্নিত করার জন্য।

উদাহরণ:

-   Gap Recovered
-   High Priority
-   VIP Customer

### C. Followup Tag

Followup-এর ধরন চিহ্নিত করার জন্য।

উদাহরণ:

-   Call Again
-   Customer Interested
-   Waiting for Confirmation

### D. Followup Status

Followup-এর বর্তমান অবস্থা বোঝানোর জন্য।

উদাহরণ:

-   Pending
-   Completed
-   Not Interested

### E. Default Order Tag

নতুন অর্ডারে স্বয়ংক্রিয়ভাবে কোন Tag যুক্ত হবে।

### F. Cancel Reasons

অর্ডার Cancel হওয়ার কারণ সংরক্ষণ করা।

স্ক্রিনশটে দেখা যায়:

-   Other
-   Over Price
-   Call/Size
-   Duplicated

### G. Cancel Reason Required

অর্ডার Cancel করার সময় কারণ দেওয়া বাধ্যতামূলক হবে কি না।

### H. Failed Order Delete Reasons

Failed Order Delete করার কারণ তৈরি করা।

স্ক্রিনশটে উদাহরণ:

-   Fake Order
-   Duplicate
-   Already Ordered
-   Not Interested
-   Wrong Number

### I. Failed Delete Reason Required

Failed Order Delete করার সময় Reason দেওয়া বাধ্যতামূলক কি না।

### J. District Required for Status

কোনো নির্দিষ্ট Status দেওয়ার সময় District নির্বাচন বাধ্যতামূলক করা।

### K. Order Tag Required for Status

কোনো নির্দিষ্ট Status দেওয়ার সময় Order Tag বাধ্যতামূলক করা।

## ২.৫ Order Statuses

এখানে অর্ডারের বিভিন্ন Status তৈরি ও পরিচালনা করা হয়।

  -----------------------------------------------------------------------
  Setting Name                        Description
  ----------------------------------- -----------------------------------
  Additional Statuses                 অর্ডারের জন্য অতিরিক্ত Status তৈরি
                                      করা।

  Failed Order Statuses               Failed Order-এর জন্য আলাদা Status
                                      তৈরি করা।

  Pre Order Statuses                  Pre Order-এর জন্য আলাদা Status তৈরি
                                      করা।

  Failed Order Search Click           Failed Order Search করার সময় কোন
                                      তথ্য বা Details দেখাবে।

  Failed Order Address                Failed Order-এর Address কীভাবে
                                      দেখাবে।

  Additional Return Statuses          Return-এর জন্য অতিরিক্ত Status তৈরি
                                      করা।

  Auto Payment Statuses               নির্দিষ্ট Payment Status স্বয়ংক্রিয়ভাবে
                                      ব্যবহারের ব্যবস্থা।

  Additional Courier Statuses         Courier-এর জন্য অতিরিক্ত Status তৈরি
                                      করা।

  Everyone-Visible Statuses           সব Employee কোন কোন Status দেখতে
                                      পারবে তা নির্ধারণ।

  Status Colors                       Dashboard Chart-এ Status অনুযায়ী রং
                                      নির্ধারণ।

  Show in Menu & Order Status Select  Status Menu এবং Order Status
                                      Selection-এ দেখানো হবে কি না।
  -----------------------------------------------------------------------

**Additional Statuses-এর উদাহরণ:**

-   Baby Oil Single
-   Baby Oil Double
-   Combo
-   COD Change
-   Miss Whats Call
-   Pending
-   New WhatsApp

এগুলো স্ক্রিনশটে থাকা উদাহরণ; নিজের ব্যবসা অনুযায়ী Status তৈরি করা যাবে।

## ২.৬ Search & Display

এই অংশে Order List, Failed Order List, Followup List এবং Customer List-এ
কোন তথ্য দেখাবে তা নির্ধারণ করা হয়।

### A. Order List Items

অর্ডার লিস্টে দেখানোর তথ্য নির্বাচন:

-   Status
-   Select
-   Notes
-   Invoice ID
-   Information
-   Date
-   Address
-   Order Source
-   Courier
-   Employee
-   Summary
-   Reference ID
-   Lead
-   User Agent
-   Tag
-   UTM

### B. Courier Column Style

Courier Information কীভাবে দেখাবে।

-   Compact
-   অন্যান্য উপলব্ধ Display Style

### C. Inline Status Change

Order List থেকেই Status পরিবর্তন করার অনুমতি।

### D. Product Quantity Position

পণ্যের নামের আগে বা পরে Quantity দেখানোর নিয়ম।

### E. Duplicate Order Color

Duplicate Order-এর জন্য আলাদা রং নির্বাচন।

### F. Multiple Orders in One Exchange

একাধিক অর্ডার Exchange করার সুবিধা চালু বা বন্ধ।

### G. Failed Order List Items

Failed Order List-এ দেখানোর তথ্য:

-   Select
-   Action
-   Date
-   Note
-   Full Address
-   Order Items
-   Last Update
-   Status
-   Order Source
-   IP
-   User Agent

### H. Followup List Items

Followup List-এ দেখানোর তথ্য:

-   Schedule Date
-   Customer
-   Mobile Number
-   Courier Score
-   Followup Notes
-   Customer Notes
-   Type
-   Followup Tag
-   Followup Status
-   Order Product
-   SMS Status
-   Outlet
-   Assigned
-   Created By
-   Created At

### I. Customer List Items

Customer List-এ দেখানোর তথ্য:

-   Name & Number
-   Orders
-   Delivered / Completed
-   Courier Score
-   Ordered Products
-   Additional Info
-   Tag
-   Customer Notes
-   Status
-   Followup
-   Skip Followup
-   Employee

------------------------------------------------------------------------

# ৩. Invoice Settings

**ধরন:** Invoice & Printing Configuration

Invoice Settings-এর কাজ হলো অর্ডারের Invoice, প্রিন্ট, ডিজাইন, কাস্টমার কপি
এবং Courier Invoice নিয়ন্ত্রণ করা।

## ৩.১ Print Options

এই অংশে Invoice Print-এর বিভিন্ন অপশন নিয়ন্ত্রণ করা হয়।

-   Print Options Enable/Disable
-   Invoice Print Settings
-   Print Layout
-   Print Information
-   Invoice Content Display
-   Invoice Print Format

**নোট:** স্ক্রিনশটের এই অংশের কিছু ছোট Label স্পষ্টভাবে পড়া যাচ্ছে না। তাই
এখানে দৃশ্যমান কার্যকরী বিভাগগুলো উল্লেখ করা হয়েছে; অস্পষ্ট সেটিংসের নাম অনুমান
করে যোগ করা হয়নি।

## ৩.২ Invoice Elements

Invoice-এ কোন কোন তথ্য দেখানো হবে তা নিয়ন্ত্রণ করে।

উদাহরণ:

-   Business Information
-   Customer Information
-   Product Information
-   Product Quantity
-   Product Price
-   Total Amount
-   Shipping Charge
-   Discount
-   Payment Information
-   Invoice Number
-   Additional Text

## ৩.৩ Invoice Text

Invoice-এ বিভিন্ন জায়গায় Custom Text যুক্ত করার ব্যবস্থা।

স্ক্রিনশটে Invoice Text নামে আলাদা বিভাগ রয়েছে।

এখানে সাধারণত ব্যবহারযোগ্য কনটেন্ট:

-   Invoice Header Text
-   Invoice Footer Text
-   Customer Instruction
-   Payment Instruction
-   Delivery Instruction
-   Additional Message

## ৩.৪ Invoice Styles

এখানে Invoice-এর ডিজাইন নির্বাচন করা যায়।

স্ক্রিনশটে অনেকগুলো Invoice Template দেখা যাচ্ছে। প্রতিটি Template-এর পাশে
Select করার অপশন রয়েছে।

**কাজ:**

-   নিজের ব্যবসার উপযোগী Invoice Design নির্বাচন।
-   প্রিন্টের জন্য উপযুক্ত Layout নির্বাচন।
-   Customer Copy এবং Courier Copy-এর প্রয়োজন অনুযায়ী Template নির্বাচন।

## ৩.৫ Product & Display

এই অংশে Product এবং Invoice-এর Display সম্পর্কিত অপশন রয়েছে।

-   Show Product Information
-   Show Product Image
-   Show Product SKU
-   Show Product Name
-   Show Product Price
-   Product Quantity Position
-   Product Display Style

**নোট:** Invoice বিভাগের কিছু সাব-সেটিংসের নাম স্ক্রিনশটে খুব ছোট হওয়ায় হুবহু
পড়া সম্ভব হয়নি। এগুলোকে কার্যকরী বিভাগ হিসেবে সাজানো হয়েছে, হুবহু Label-এর
তালিকা হিসেবে নয়।

------------------------------------------------------------------------

# ৪. Customer Settings

**ধরন:** Customer Management

এই সেকশনে Customer-এর তথ্য, Followup, Reminder এবং Additional Fields
নিয়ন্ত্রণ করা হয়।

## ৪.১ Statuses

Customer-এর জন্য আলাদা Status তৈরি করা।

উদাহরণ:

-   Regular Customer
-   VIP Customer
-   New Customer
-   Inactive Customer

একাধিক Status কমা (,) দিয়ে যুক্ত করা যায়।

## ৪.২ Customer Tags

Customer-কে আলাদা ক্যাটাগরিতে ভাগ করার জন্য Tag তৈরি করা।

উদাহরণ:

-   Regular
-   VIP
-   Wholesale
-   Interested
-   Repeat Customer

একাধিক Tag কমা (,) দিয়ে যুক্ত করা যায়।

## ৪.৩ Additional Alert Before (Days)

Customer-এর নির্দিষ্ট তারিখের আগে কত দিন থেকে Alert দেখাবে তা নির্ধারণ করা।

উদাহরণ: কোনো Customer-এর Birthday ২০ ডিসেম্বর হলে ৭ দিন আগে Reminder দিতে
চাইলে এখানে 7 দেওয়া যেতে পারে।

এই অপশন Additional Fields-এর Date Type-এর সঙ্গে সম্পর্কিত।

## ৪.৪ Notes UI

Customer Notes-এর Display Mode নির্বাচন।

  Option        কাজ
  ------------- --------------------------
  New           নতুন Notes দেখানো।
  Last 7 Days   গত ৭ দিনের Notes দেখানো।
  Old           পুরোনো Notes দেখানো।

## ৪.৫ Followup Assign

Customer Followup কোন পদ্ধতিতে Assign হবে তা নির্বাচন করা।

স্ক্রিনশটে `Followup Distribution` দেখা যাচ্ছে।

## ৪.৬ View Not Assigned Followup

Assign না হওয়া Followup কর্মচারীরা দেখতে পারবে কি না।

## ৪.৭ Followup Negative Button

Followup-এ Negative Button দেখানো হবে কি না। যেমন: Customer Interested
নয়।

## ৪.৮ Followup Reason on Set Followup

Followup সেট করার সময় Reason দেওয়া বাধ্যতামূলক হবে কি না।

## ৪.৯ Additional Fields

Customer-এর জন্য নিজের প্রয়োজন অনুযায়ী নতুন Field তৈরি করা।

স্ক্রিনশটে তিনটি Column রয়েছে:

  Column   Description
  -------- ---------------------------------
  Name     Field-এর নাম।
  Type     Field-এর ধরন।
  Action   Field Edit বা Delete করার অপশন।

`+ Add New` দিয়ে নতুন Field তৈরি করা যায়।

উদাহরণ:

-   Birthday
-   Anniversary
-   Customer Profession
-   Alternative Number
-   Customer Location
-   Special Notes

------------------------------------------------------------------------

# ৫. Others Settings

**ধরন:** System & HRM Configuration

Others Settings-এর মধ্যে App, Dashboard, HRM Attendance, Payroll, HR
Documents এবং Display Settings রয়েছে।

## ৫.১ App Settings

  Setting Name       Description
  ------------------ --------------------------------------------
  Open WhatsApp In   WhatsApp কোথায় Open হবে: App অথবা Browser।

## ৫.২ Dashboard

  -----------------------------------------------------------------------
  Setting Name                        Description
  ----------------------------------- -----------------------------------
  Amount on Dashboard Charts          Dashboard-এর Chart-এ Amount কীভাবে
                                      দেখাবে।

  Shipping on Dashboard Sales         Dashboard Sales-এর সঙ্গে Shipping
                                      Charge অন্তর্ভুক্ত হবে কি না।
  -----------------------------------------------------------------------

**Amount on Dashboard Charts:**

-   Always Visible
-   Button to View
-   Disable

**Shipping on Dashboard Sales:**

-   With Shipping
-   Without Shipping

## ৫.৩ HRM Attendance

এই অংশে কর্মচারীদের Attendance System নিয়ন্ত্রণ করা হয়।

  -----------------------------------------------------------------------
  Setting Name                        Description
  ----------------------------------- -----------------------------------
  Attendance Type                     Attendance কীভাবে নেওয়া হবে।

  Idle Threshold (minutes)            কতক্ষণ নিষ্ক্রিয় থাকলে Idle হিসেবে
                                      বিবেচিত হবে।

  Remote Idle Tracking                কর্মচারীর Remote Activity বা Idle
                                      Time Track করা।

  Remote Overtime                     Remote Overtime গণনা করা।

  Weekend / Holiday Overtime          ছুটির দিনে Overtime গণনা করা।

  Leave Pro-rata (Joining Date)       Joining Date অনুযায়ী Leave হিসাব
                                      করা।

  Prayer Break                        নামাজের বিরতি Attendance System-এ
                                      বিবেচনা করা।

  Multiple Breaks                     একাধিক Break নেওয়ার অনুমতি।

  Break Types                         Break-এর ধরন তৈরি করা।

  Map Several Employees to a Device   একটি Attendance Device-এর সঙ্গে
                                      একাধিক Employee যুক্ত করা।

  Require Check-in                    Employee-কে Check-in করতে বাধ্য করা।

  Auto Check-out at Midnight          রাত ১২টায় স্বয়ংক্রিয়ভাবে Check-out
                                      করা।

  Check-in Location                   Check-in-এর জন্য Location
                                      Verification চালু করা।

  Office Latitude                     অফিসের Latitude নির্ধারণ।

  Office Longitude                    অফিসের Longitude নির্ধারণ।

  Allowed Distance (meter)            অফিসের কত মিটারের মধ্যে Check-in করা
                                      যাবে।

  Computer (Laptop / Desktop)         কম্পিউটার দিয়ে Attendance অনুমোদন।

  Office IP (optional)                নির্দিষ্ট Office IP থেকে Attendance
                                      অনুমোদন।
  -----------------------------------------------------------------------

**Attendance Type-এর অপশন:**

-   Manual (Check In/Out)
-   Auto From Activity
-   Device (Biometric)

**উদাহরণ:** Office Latitude ও Longitude দিয়ে অফিসের অবস্থান সেট করা হলে
Allowed Distance অনুযায়ী কর্মচারী Check-in করতে পারবে।

## ৫.৪ HRM Payroll Rules

Employee Salary এবং Payroll হিসাব করার নিয়ম এখানে নির্ধারণ করা হয়।

  -----------------------------------------------------------------------
  Setting Name                        Description
  ----------------------------------- -----------------------------------
  Overtime Rate (per hour)            প্রতি ঘণ্টা Overtime-এর অতিরিক্ত টাকা।

  Due Deduction (per hour)            প্রতি ঘণ্টা অনুপস্থিতি বা ঘাটতির জন্য
                                      টাকা কাটার পরিমাণ।

  Attendance Bonus                    Attendance অনুযায়ী Bonus।

  Timely Bonus                        সময়মতো উপস্থিতির জন্য Bonus।

  Daily Salary                        দৈনিক বেতন হিসাবের পদ্ধতি।

  Deduct Salary for Absent Days       অনুপস্থিত দিনের জন্য Salary কাটা হবে
                                      কি না।

  Deduct Salary for Unpaid Leave      Unpaid Leave-এর জন্য Salary কাটা হবে
                                      কি না।

  Late Deduction --- 1 Day Salary per Late Attendance-এর ভিত্তিতে Salary
  Late Days                           Deduction।
  -----------------------------------------------------------------------

**Daily Salary-এর দুটি অপশন:**

-   Base ÷ 30
-   Base ÷ Working Days

উদাহরণ: মাসিক Salary ১৫,০০০ টাকা হলে Base ÷ 30 পদ্ধতিতে দৈনিক Salary হবে
৫০০ টাকা।

## ৫.৫ HR Documents

Employee-এর HR Documents-এ ব্যবহারের জন্য Signature Information সেট করা
হয়।

  Setting Name      Description
  ----------------- ------------------------------------
  Signatory Name    যিনি ডকুমেন্টে স্বাক্ষর করবেন তার নাম।
  Designation       স্বাক্ষরকারীর পদবি।
  Signature Image   স্বাক্ষরের ছবি Upload করা।

এগুলো Payroll, ID Card এবং HR Documents-এ ব্যবহার করা যেতে পারে।

## ৫.৬ Display Settings

  -----------------------------------------------------------------------
  Setting Name                        Description
  ----------------------------------- -----------------------------------
  DataTable Default Entries           Table-এ ডিফল্ট কতটি Row দেখাবে।

  Customer List Default Entries       Customer List-এ ডিফল্ট কতটি Row
                                      দেখাবে।

  DataTable Mode                      Table কীভাবে Display হবে।

  Dashboard Default Date              Dashboard-এর Default Date Range।
  -----------------------------------------------------------------------

উদাহরণ:

-   DataTable Default Entries: 10
-   Customer List Default Entries: Same as above
-   DataTable Mode: Responsive
-   Dashboard Default Date: This Month

------------------------------------------------------------------------

# ৬. Courier Configuration

**ধরন:** Courier Integration

এটি Courier Service-এর সঙ্গে BizMation-এর Integration এবং Parcel
Management নিয়ন্ত্রণ করে।

  -----------------------------------------------------------------------
  Setting Name                        Description
  ----------------------------------- -----------------------------------
  Enable Courier                      Courier Integration চালু বা বন্ধ করা।

  Send to (In Courier) Only from API  API-এর মাধ্যমে Courier-এ পাঠানো
                                      অর্ডারগুলোকে In Courier হিসেবে
                                      দেখানো।

  Allow API to Make "Completed"       API-এর মাধ্যমে Order Completed করা
                                      যাবে কি না।

  Allow Duplicate Parcel ID           একই Parcel ID একাধিকবার ব্যবহার করা
                                      যাবে কি না।

  "Pending Return" if COD are 0 Tk    COD Amount শূন্য হলে Pending Return
                                      Status ব্যবহার করা হবে কি না।

  Default COD Charge (%)              COD-এর জন্য ডিফল্ট চার্জের শতাংশ।

  Return/Damage will be charge from   Return বা Damage-এর চার্জ Courier
  Courier                             থেকে নেওয়া হবে কি না।

  Pre-select Default Account          Courier Account স্বয়ংক্রিয়ভাবে আগে
                                      থেকে Select থাকবে কি না।

  Default Courier                     ডিফল্ট Courier নির্বাচন।

  Steadfast Opens On Pre-selected     Steadfast খুললে আগে থেকে নির্ধারিত
  Account                             Account Select হবে কি না।

  Default Courier Note                Courier-এর কাছে পাঠানোর Default
                                      Note।
  -----------------------------------------------------------------------

## ৬.১ Courier Configuration-এর প্রতিটি অপশনের উদাহরণ

### Enable Courier

Courier Integration চালু থাকলে সিস্টেম থেকে Courier-এ Parcel পাঠানো যাবে।

### Default Courier

যেমন:

-   Steadfast
-   Pathao
-   RedX
-   অন্যান্য সংযুক্ত Courier

### Default COD Charge (%)

Courier যদি COD Collection-এর জন্য চার্জ নেয়, তাহলে এখানে ডিফল্ট Percentage
সেট করা যায়।

### Default Courier Note

Courier-কে পাঠানোর নির্দেশনা বা Note।

**উদাহরণ:**

> Customer-এর সঙ্গে যোগাযোগ করে Parcel Delivery করবেন। পণ্য যাচাই করে
> সঠিকভাবে হস্তান্তর করবেন।

------------------------------------------------------------------------

# ৭. Cash Flow Settings

তোমার দেওয়া Settings Menu-তে Cash Flow নামে একটি Tab দেখা যাচ্ছে। তবে
Cash Flow-এর ভিতরের Configuration-এর স্ক্রিনশট দেওয়া হয়নি।

তাই এর ভিতরের নির্দিষ্ট Setting-এর নাম অনুমান করে দেওয়া হচ্ছে না।

------------------------------------------------------------------------

# ৮. Status Roadmap

Status Roadmap নামে একটি Tab রয়েছে। এই অংশের ভিতরের স্ক্রিনশট নেই।

এটির কাজ ও নির্দিষ্ট অপশনগুলো নির্ভুলভাবে তালিকাভুক্ত করতে এর ভিতরের পেজটি
দেখতে হবে।

------------------------------------------------------------------------

# ৯. Settings Configuration Checklist

নিচের Checklist ব্যবহার করে ধাপে ধাপে সব Settings Configure করতে পারবে।

## General Info

-   [ ] Business Name
-   [ ] Business Mobile
-   [ ] Account Alert Number
-   [ ] Business Email
-   [ ] Web URL
-   [ ] Business Address
-   [ ] Business Logo

## Order -- Basic Settings

-   [ ] Currency Symbol
-   [ ] Default Shipping Charge
-   [ ] Low Stock Alert Qty
-   [ ] Redirect After Order Created

## Order -- Stock & Behavior

-   [ ] Stock Out Product can Order
-   [ ] Stock Out can Submit Courier
-   [ ] Same Item Twice
-   [ ] Variation Selection
-   [ ] Upsell Basic
-   [ ] Return Qty Actions
-   [ ] Return Before Booking
-   [ ] Unsaved Changes Alert
-   [ ] Status Added At
-   [ ] Purchase Quantity Decimal
-   [ ] Hold Followup
-   [ ] Hand Delivery Payment
-   [ ] Delivered & Completed on Create
-   [ ] Auto Generate SKU
-   [ ] Decrease Stock On

## Order -- Employee & Access

-   [ ] Order Employee
-   [ ] New Order Assign To
-   [ ] Pending Queue
-   [ ] Max Assign
-   [ ] Queue Assign To
-   [ ] Distribution Rules
-   [ ] Break & Shift Rules
-   [ ] View Not Assigned Orders
-   [ ] View Everyone's Orders
-   [ ] Duplicate Pre Order Check

## Order -- Tags & Statuses

-   [ ] Order Sources
-   [ ] Order Tags
-   [ ] Followup Tags
-   [ ] Followup Statuses
-   [ ] Default Order Tag
-   [ ] Cancel Reasons
-   [ ] Cancel Reason Required
-   [ ] Failed Delete Reasons
-   [ ] Failed Delete Reason Required
-   [ ] District Required for Status
-   [ ] Order Tag Required for Status

## Order -- Order Statuses

-   [ ] Additional Statuses
-   [ ] Failed Order Statuses
-   [ ] Pre Order Statuses
-   [ ] Failed Order Search Click
-   [ ] Failed Order Address
-   [ ] Additional Return Statuses
-   [ ] Auto Payment Statuses
-   [ ] Additional Courier Statuses
-   [ ] Everyone-Visible Statuses
-   [ ] Status Colors
-   [ ] Menu Status Visibility

## Order -- Search & Display

-   [ ] Order List Items
-   [ ] Courier Column Style
-   [ ] Inline Status Change
-   [ ] Product Quantity Position
-   [ ] Duplicate Order Color
-   [ ] Multiple Orders in One Exchange
-   [ ] Failed Order List Items
-   [ ] Followup List Items
-   [ ] Customer List Items

## Invoice

-   [ ] Print Options
-   [ ] Invoice Elements
-   [ ] Invoice Text
-   [ ] Invoice Styles
-   [ ] Product & Display

## Customer

-   [ ] Customer Statuses
-   [ ] Customer Tags
-   [ ] Additional Alert Before (Days)
-   [ ] Notes UI
-   [ ] Followup Assign
-   [ ] View Not Assigned Followup
-   [ ] Followup Negative Button
-   [ ] Followup Reason on Set Followup
-   [ ] Additional Fields

## Others -- App & Dashboard

-   [ ] Open WhatsApp In
-   [ ] Dashboard Chart Amount
-   [ ] Dashboard Sales Shipping

## Others -- HRM Attendance

-   [ ] Attendance Type
-   [ ] Idle Threshold
-   [ ] Remote Idle Tracking
-   [ ] Remote Overtime
-   [ ] Weekend/Holiday Overtime
-   [ ] Leave Pro-rata
-   [ ] Prayer Break
-   [ ] Multiple Breaks
-   [ ] Break Types
-   [ ] Map Employees to Device
-   [ ] Require Check-in
-   [ ] Auto Check-out
-   [ ] Check-in Location
-   [ ] Office Latitude & Longitude
-   [ ] Allowed Distance
-   [ ] Computer Attendance
-   [ ] Office IP

## Others -- Payroll & Display

-   [ ] Overtime Rate
-   [ ] Due Deduction
-   [ ] Attendance Bonus
-   [ ] Timely Bonus
-   [ ] Daily Salary
-   [ ] Absent Salary Deduction
-   [ ] Unpaid Leave Deduction
-   [ ] Late Deduction
-   [ ] HR Documents
-   [ ] DataTable Entries
-   [ ] Customer List Entries
-   [ ] DataTable Mode
-   [ ] Dashboard Default Date

## Courier Configuration

-   [ ] Enable Courier
-   [ ] API Submission
-   [ ] API Completed Permission
-   [ ] Duplicate Parcel ID
-   [ ] Pending Return if COD 0
-   [ ] Default COD Charge
-   [ ] Return/Damage Charge
-   [ ] Pre-select Default Account
-   [ ] Default Courier
-   [ ] Steadfast Pre-selected Account
-   [ ] Default Courier Note

## Other Sections

-   [ ] Cash Flow Settings
-   [ ] Status Roadmap

------------------------------------------------------------------------

# ১০. Settings Configure করার সঠিক Order

সব সেটিংস একসঙ্গে পরিবর্তন না করে নিচের ক্রম অনুসরণ করা ভালো।

1.  **General Info:** প্রথমে Business Information সম্পূর্ণ করো।
2.  **Order Basic Settings:** Currency, Shipping Charge ও Low Stock সেট
    করো।
3.  **Stock & Behavior:** Stock Management এবং Return Rules ঠিক করো।
4.  **Employee & Access:** কোন Employee কী করতে পারবে সেট করো।
5.  **Tags & Statuses:** Order Status, Cancel Reason, Followup Tag তৈরি
    করো।
6.  **Order Search & Display:** প্রয়োজনীয় তথ্যগুলো Order List-এ দেখাও।
7.  **Invoice:** Invoice Template এবং Print Configuration ঠিক করো।
8.  **Customer:** Customer Tags, Followup এবং Additional Fields তৈরি
    করো।
9.  **Courier:** Courier Account ও API Configuration সেট করো।
10. **Others:** HRM, Attendance, Payroll ও Dashboard Configuration করো।
11. **Cash Flow ও Status Roadmap:** সংশ্লিষ্ট পেজ দেখে Configure করো।
12. **Final Testing:** একটি Test Order তৈরি করে সম্পূর্ণ Workflow পরীক্ষা
    করো।

## বিশেষ সতর্কতা

Stock, Return, Payment, Courier API এবং Employee Access-এর Settings
পরিবর্তনের আগে Test Order দিয়ে যাচাই করবে। কারণ ভুল Configuration হলে
বাস্তব অর্ডারের হিসাব, স্টক ও ডেলিভারি প্রক্রিয়ায় সমস্যা হতে পারে।

------------------------------------------------------------------------

## Documentation-এর সীমাবদ্ধতা

এই ডকুমেন্টটি ব্যবহারকারীর দেওয়া BizMation Settings-এর স্ক্রিনশটের ভিত্তিতে
তৈরি। Invoice-এর কিছু ছোট লেখা স্পষ্টভাবে পড়া যায়নি। Cash Flow এবং Status
Roadmap-এর ভিতরের পেজের স্ক্রিনশটও দেওয়া হয়নি। তাই ওই অংশগুলোর অদেখা
Setting-এর নাম বা আচরণ নিশ্চিত করে বলা হয়নি।

Cash Flow, Status Roadmap এবং Invoice Settings-এর আরও পরিষ্কার স্ক্রিনশট
পাওয়া গেলে এই Documentation-এ সেগুলোর প্রতিটি অপশনের হুবহু নাম ও বিস্তারিত
ব্যাখ্যা যোগ করা যাবে।
