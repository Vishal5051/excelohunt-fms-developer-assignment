# Solution

## 1. Project setup

When I first set up the project, I noticed that the architecture was split into three main parts:
- A Next.js frontend (serving the dashboard interface)
- A Cloudflare Workers backend (built with the Hono routing framework)
- A Supabase project (which handles the PostgreSQL database and user authentication)

To get everything running on my local machine, I followed a structured sequence of steps:
1. **Supabase Database Setup:** I created a new database project in my Supabase account. Once it was ready, I opened the Supabase SQL editor, pasted the contents of `backend/schema.sql`, and ran it. This set up all the tables (like `users`, `tasks`, `companies`, and `company_holidays`) along with their relationships and initial structure.
2. **Environment Variables:** I created the configuration files from the templates provided in the repository. I copied `backend/.dev.vars.example` to `backend/.dev.vars` and `frontend/.env.example` to `frontend/.env.local`. I made sure to use only the local environment variable names, without putting any real credentials in the Git history.
3. **Backend Service:** I ran `npm install` inside the `backend` folder to download the dependencies. Once the installation was complete, I used Wrangler to start the backend local server by running `npm run dev`. This started the Workers backend at `http://127.0.0.1:8787`.
4. **Database Seeding:** With the backend running and the database tables created, I ran `node scripts/seed.js` from the repository root. This populated the database tables with dummy users, active workflow instances, and historical tasks so that I would have mock data for testing.
5. **Frontend Service:** I moved to the `frontend` folder, ran `npm install`, and started the Next.js development server using `npm run dev`. It started running on `http://localhost:3000`.
6. **Logging In:** I tested logging in with the seeded accounts (using the password `Password123!` for all roles). The user accounts allowed me to see the dashboard as a member, controller, admin, or superadmin.

### Environment Variables Used

On the backend side, I configured these variables in `.dev.vars`:
- `SUPABASE_URL`: The URL endpoint of the Supabase project.
- `SUPABASE_SERVICE_ROLE_KEY`: The service role API key used for executing administrative queries.
- `ALLOWED_ORIGINS`: A comma-separated list of origins permitted to communicate with the API (configured to match my local frontend URL).

On the frontend side, I configured these variables in `.env.local`:
- `NEXT_PUBLIC_API_URL`: The base URL pointing to the Cloudflare Workers local backend.
- `NEXT_PUBLIC_SUPABASE_URL`: The Supabase project endpoint.
- `NEXT_PUBLIC_SUPABASE_ANON_KEY`: The public anonymous key for Supabase client-side interaction.

There are also optional variables listed in the templates for integrations like sending emails, AI assistants, push notifications, and cron jobs. However, since they were not needed to complete the core workload and navigation requirements, I left them unconfigured.

### Setup Problems I Faced

During the setup process, I ran into three issues that I had to investigate and resolve:

1. **404 Error on Worker Root:** When I first opened `http://127.0.0.1:8787/api` to verify if the backend was running, the browser returned a 404 page. I initially thought the worker was broken. After opening the backend code, I checked the router files and found that the backend does not define a catch-all `/api` route. Instead, it only defines specific endpoints like `/api/login` and `/api/performance/workload`. Opening those specific paths showed that the API was actually responding correctly.
2. **CORS Failures During Login:** When I first tried logging in from the Next.js dashboard, the request failed with a CORS error. I found that my local frontend was serving on a port that didn't match the `ALLOWED_ORIGINS` configuration in my backend `.dev.vars` file. I updated `ALLOWED_ORIGINS` to match the exact frontend URL, restarted the worker, and the frontend was able to complete the authentication request.
3. **Heartbeat Schema Cache Mismatch:** After logging in, the browser console showed that the heartbeat requests were returning a database error. The API was reporting that the column `users.is_online` did not exist in the database schema cache. I checked the PostgreSQL schema on Supabase and verified that `is_online` was missing. Although this schema mismatch occurred, it only affected user status tracking and did not block authentication, task performance, or the workload management calculations. I left the database structure as it was and proceeded with the assignments.

---

## 2. Task 1 - Controller sidebar navigation

In Task 1, my goal was to secure and organize the navigation items shown in the sidebar for the Process Controller. 

### Understanding the Existing Code

When I opened `frontend/src/app/dashboard/controller/page.tsx`, I saw that the Controller dashboard already had the five core management modules fully built:
- **Active Instances** (rendering running workflows)
- **Team Members** (listing personnel)
- **Overdue Tasks** (tracking tasks past their due dates)
- **Task Rejections** (showing items needing review)
- **SLA Requests** (displaying turnaround limit extensions)

The Controller dashboard loaded these views inside a single page using a local `activeTab` React state. However, the sidebar component (`frontend/src/components/shared-components/sidebar/sidebar.tsx`) is a separate global UI module. Originally, clicking options in the sidebar did not update the active view on the main Controller page. In fact, these Controller management options were rendered globally, meaning regular Members could see them.

### What I Changed

I modified `sidebar.tsx` to group the five Controller options inside a secure conditional block. I defined a boolean check `isControllerUser` that checks if the logged-in user is a `'controller'` or a `'member'` with the workflow role of `'interim_manager'`. This ensures that regular Members see only their own navigation choices (`Dashboard`, `Company`, `TAT Requests`) while the Controller dashboard options remain completely hidden from them.

I also changed how sidebar navigation updates the active view. Instead of using local state callbacks, I connected the sidebar options to the Controller dashboard using URL query parameters:
- `/dashboard/controller?tab=instances` (for Active Instances)
- `/dashboard/controller?tab=users` (for Team Members)
- `/dashboard/controller?tab=overdue` (for Overdue Tasks)
- `/dashboard/controller?tab=rejections` (for Task Rejections)
- `/dashboard/controller?tab=sla-requests` (for SLA Requests)

Inside `frontend/src/app/dashboard/controller/page.tsx`, I parsed the `tab` parameter from the URL using the Next.js `useSearchParams()` hook. I validated the value against a list of allowed tabs. If a user tries to access an invalid tab, the dashboard defaults to the main `'overview'` tab.

### Why I Selected This Approach

I chose to use URL query parameters for routing instead of adding a global state store because:
- **State Synchronization:** It automatically keeps the selected tab in sync between the sidebar and the dashboard content, even on page refreshes or when sharing a link.
- **Simplicity:** It avoids writing extra context providers or store selectors.
- **Deep Linking:** It allows controllers to directly bookmark specific modules (like Task Rejections) for faster access.
- **Clean UI Flow:** Mobile drawer navigation can reuse the same query parameter structure, reducing duplicate code.

---

## 3. Task 2 - Workload Management

The core of Task 2 was implementing the per-person daily workload and capacity calculations. The Process Controller needs to see exactly how loaded each team member is on a specific day to balance the team's tasks before deadlines slip.

### What I Found in the Existing Code

I first inspected the codebase to see how performance calculations were structured. I found that the project already had a partial workload implementation:
- The backend had a performance controller (`performance.controller.js`) and routes (`performance.routes.js`).
- The backend had a helper module `src/utils/businessCalendar.js` to compute working minutes while accounting for weekends, company holidays, and the lunch break (13:30–14:30).
- The frontend had a `workload_modal.tsx` file that defined UI styles, progress bars, and list rendering.

The existing code had several limitations. The daily capacity was hardcoded to a constant value of 480 minutes in the frontend, and the backend did not calculate individual occupancy percentages, remaining capacity, or smart statuses. I extended the existing performance module instead of building a separate system because:
- It was already integrated with the company-scoped database tables.
- Reusing the existing endpoints prevented duplicate SQL queries.
- It kept the codebase dry and respected the original design.

### Backend Changes

I updated the workload queries in `performance.controller.js` to fetch and compute calculations for a single date. The API now accepts a `date` query parameter (defaulting to the current date in Asia/Kolkata) and returns the following values per active team member:

- **dailyCapacityMinutes:** Calculated by calling `calculateWorkingMinutes` from `businessCalendar.js`. If the selected date is a weekend or holiday, the capacity is set to `0` and a `isNonWorkingDay` flag is returned as `true`.
- **assignedMinutes:** The sum of `estimated_minutes` for all workflow and manual tasks assigned to the user that are due on the target date.
- **completedAllocatedMinutes:** The sum of `estimated_minutes` for tasks due on that day that have been completed and approved.
- **completedActualMinutes:** The sum of actual time spent on finished tasks, fetched from `task_performance_logs`.
- **remainingMinutes:** The sum of `estimated_minutes` for tasks due on that day that are still incomplete (marked as `LOCKED`, `IN_PROGRESS`, `REJECTED`, or `PENDING_APPROVAL`).
- **occupancyPercentage:** The percentage of assigned minutes relative to daily capacity. If the capacity is zero, the occupancy is `0`. I did not cap this value at 100%, because if a member has 600 minutes of work assigned on a 480-minute workday, their occupancy reads `125%`, which correctly alerts the Controller of overload.
- **remainingCapacityFromNow:** The working minutes left in the day starting from the current time. If the selected day is in the past, it is set to `0`. If it is in the future, it equals the full day's capacity.

### Smart-Estimation Status

I implemented the status calculation by comparing the member's remaining work with their remaining capacity for the day. I evaluated the states in this order:

1. **NO_LOAD:** If the member has no tasks assigned, or if the daily capacity is zero.
2. **DELAYED:** If any incomplete task due on the selected date has already passed its due time.
3. **BEHIND:** If the member's total `remainingMinutes` is greater than their `remainingCapacityFromNow`. This indicates they have more work left than working hours remaining.
4. **AHEAD:** If the member's `remainingMinutes` is less than or equal to 80% of their `remainingCapacityFromNow` (`remainingMinutes <= remainingCapacityFromNow * 0.8`).
5. **ON_TIME:** If the work fits within the remaining time but doesn't meet the 80% threshold.

I checked the status order carefully because an overdue task must trigger a `DELAYED` status immediately, even if the user has plenty of remaining capacity overall.

### Frontend Changes

I refactored `workload_modal.tsx` to display the new calculations. I removed the hardcoded 480-minute constant and updated the interface to consume the backend data directly. 

The workload view displays:
- A calendar date picker and quick navigation buttons (Yesterday, Today, Tomorrow, Day After) to select a single date.
- A search input to filter team members by name.
- High-level aggregate cards showing the company's total tasks, total estimated minutes, and completion rate.
- A member list displaying each member's name, role, occupancy bar, assigned time, remaining time, completed time, and workload status.
- Expandable member rows that slide open to display the day's tasks, including task type (Workflow vs. Manual), status, estimated minutes, actual logged minutes, and due time.

### Controller, Admin, and Member Access

I integrated the Workload Management view into the different user dashboards as follows:
- **Process Controller:** Accesses the Workload Management tab from the left sidebar. This is secured so that members cannot access the route.
- **Administrator:** Accesses the Workload Management view from the main Admin dashboard. In the existing code, the Admin panel uses a tabbed navigation bar instead of the left-sidebar layout. To preserve this design, I added `Workload Management` as an additional horizontal tab in the Admin dashboard.
- **Regular Members:** Do not see any workload navigation options, keeping occupancy and smart-status metrics private to management as required.

---

## 4. Validation

I verified all changes through automated checks, API tests, and manual validation.

### Automated Verification

I ran the following commands to ensure that my changes did not introduce build issues or formatting problems:
1. **TypeScript compilation check:**
   ```bash
   cd frontend
   npx tsc --noEmit
   ```
   This command completed with **0 errors**, confirming that all interface definitions and props are fully typed.
2. **Production build check:**
   ```bash
   npm run build
   ```
   This compiled the Next.js frontend into a production bundle successfully. It verified that wrapping the dynamic page components in `Suspense` resolved the Next.js CSR static generation bailout.
3. **Git health check:**
   ```bash
   git diff --check
   ```
   This command returned no formatting or whitespace issues.

### Manual Verification

To test the business logic, I logged in with different seeded accounts and performed the following tests:
- **Role Permissions:** Logged in as `member@example.com` and verified that no workload options appeared in the sidebar or dashboard. Logged in as `controller@example.com` and `admin@example.com` to confirm that they both have full access.
- **Non-Working Days:** Selected a weekend or holiday date and verified that the capacity fell to `0`, the occupancy registered as `0%`, and the non-working day flag appeared.
- **Status Calculations:** Checked that members with overdue tasks correctly showed a `DELAYED` status chip. Verified that members with more work assigned than the capacity remaining in their shift were flagged as `BEHIND`.
- **Task Expansion:** Expanded a member card to verify that both workflow-derived tasks and manual tasks are listed, showing their status, estimated minutes, and actual logged minutes.
- **Data Consistency:** Verified that the totals reconcile correctly across the UI (`completedMinutes + remainingMinutes = assignedMinutes`).

---

## 5. Improvements with more time

If I had more time, I would improve the following aspects of the implementation:
- **Backend Query Performance:** Currently, the workload controller queries database rows and calculates values in-memory. For teams with hundreds of members and thousands of daily tasks, I would write a database function or aggregate SQL query to calculate totals directly on the database server.
- **Timezone and Calendar Customization:** The business calendar currently hardcodes the India Standard Time (IST) offset and lunch hours. I would refactor this to load the company's timezone and break times dynamically from the `companies` table.
- **Interactive Workload Balancing:** I would allow the Process Controller to drag and drop tasks between team members directly inside the workload view to rebalance overloaded shifts.
- **Persistent Tab States:** I would store the user's last selected tab in local storage so that when they return to the dashboard, it reloads their preferred layout automatically.
- **Reviewer Load Accounting:** I would extend the workload calculations to include task review assignments, as calculating the time spent reviewing other members' submissions would provide a more complete view of a controller's daily load.
