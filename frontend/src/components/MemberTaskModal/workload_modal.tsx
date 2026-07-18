import { useState, useEffect, useCallback } from "react";
import {
    CalendarDays, ChevronDown, ChevronUp, User, Clock,
    Loader2, AlertCircle, CheckCircle2, BarChart3, Search
} from "lucide-react";
import api from "@/lib/api";
import TaskModal from "@/components/task/overdue-details-modal";

// ─── Types ────────────────────────────────────────────────────────────────────

interface WorkloadTask {
    id: string;
    title: string;
    instance: string;
    client: string;
    status: string;
    estimated_minutes: number;
    turnaround_minutes: number;
    total_working_minutes: number;
    assigned_at: string | null;
    due_date: string | null;
    submitted_at: string | null;
    timeDelta: number | null; // negative = saved, positive = delayed
    roleType?: "worker" | "reviewer";
}

interface MemberWorkload {
    id: string;
    name: string;
    role: string;
    totalTasks: number;
    completedTasks: number;
    inProgressTasks: number;
    lockedTasks: number;
    totalMinutes: number;
    completedMinutes: number;
    tasks: WorkloadTask[];

    // New backend workload fields
    targetDate: string;
    dailyCapacityMinutes: number;
    assignedMinutes: number;
    completedAllocatedMinutes: number;
    completedActualMinutes: number;
    remainingMinutes: number;
    remainingCapacityFromNow: number;
    occupancyPercentage: number;
    workloadStatus: string;
    isNonWorkingDay: boolean;
}

interface MemberDetailTask {
    id: string;
    title: string;
    status: string;
    estimated_minutes: number;
    actual_minutes: number;
    due_date: string | null;
    assigned_at: string | null;
    submitted_at: string | null;
    approved_at: string | null;
    is_manual: boolean;
    instance_id: string | null;
    taskName: string;
    instance: string;
    client: string;
}

interface MemberDetailTotals {
    assignedMinutes: number;
    completedAllocatedMinutes: number;
    completedActualMinutes: number;
    remainingMinutes: number;
}

// ─── Date helpers ─────────────────────────────────────────────────────────────

function getDateForOffset(offset: number): string {
    const d = new Date();
    d.setDate(d.getDate() + offset);
    return d.toISOString().split("T")[0];
}

function formatDateLabel(dateStr: string): string {
    const d = new Date(dateStr + "T00:00:00");
    return d.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
}

function formatMinutes(mins: number): string {
    if (mins < 60) return `${mins}m`;
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    return m > 0 ? `${h}h ${m}m` : `${h}h`;
}

// ─── Constants ────────────────────────────────────────────────────────────────

const DATE_FILTERS = [
    { label: "Yesterday", offset: -1 },
    { label: "Today", offset: 0 },
    { label: "Tomorrow", offset: 1 },
    { label: "Day After", offset: 2 },
];

const STATUS_MAP: Record<string, string> = {
    NO_LOAD: "No load",
    AHEAD: "Ahead",
    ON_TIME: "On time",
    BEHIND: "Behind",
    DELAYED: "Delayed"
};

// ─── Progress/Occupancy styling logic ─────────────────────────────────────────

function getOccupancyColor(percentage: number, isNonWorkingDay: boolean): string {
    if (isNonWorkingDay) return "bg-slate-300";
    if (percentage <= 80) return "bg-emerald-500";
    if (percentage <= 100) return "bg-amber-500";
    return "bg-red-500";
}

function getOccupancyBgColor(percentage: number, isNonWorkingDay: boolean): string {
    if (isNonWorkingDay) return "bg-slate-100";
    if (percentage <= 80) return "bg-emerald-50";
    if (percentage <= 100) return "bg-amber-50";
    return "bg-red-50";
}

function getStatusBadge(status: string) {
    const map: Record<string, { label: string; cls: string }> = {
        COMPLETED: { label: "Completed", cls: "bg-emerald-100 text-emerald-700 border-emerald-200" },
        APPROVED: { label: "Approved", cls: "bg-emerald-100 text-emerald-700 border-emerald-200" },
        IN_PROGRESS: { label: "In Progress", cls: "bg-blue-100 text-blue-700 border-blue-200" },
        PENDING_APPROVAL: { label: "Pending Approval", cls: "bg-amber-100 text-amber-700 border-amber-200" },
        REJECTED: { label: "Rejected", cls: "bg-red-100 text-red-700 border-red-200" },
        LOCKED: { label: "Upcoming", cls: "bg-slate-100 text-slate-600 border-slate-200" },
    };
    const s = map[status] || { label: status, cls: "bg-muted text-muted-foreground border-border" };
    return (
        <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold border ${s.cls}`}>
            {s.label}
        </span>
    );
}

// ─── Main Component ───────────────────────────────────────────────────────────

export default function WorkloadTab() {
    const [selectedDate, setSelectedDate] = useState(getDateForOffset(0));
    const [expanded, setExpanded] = useState<string | null>(null);
    const [data, setData] = useState<MemberWorkload[]>([]);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [searchQuery, setSearchQuery] = useState("");

    // Member detailed task totals and loading states
    const [memberDetails, setMemberDetails] = useState<Record<string, { tasks: MemberDetailTask[]; totals: MemberDetailTotals }>>({});
    const [detailsLoading, setDetailsLoading] = useState<Record<string, boolean>>({});

    // Task detail modal state (reused overdue-details-modal)
    const [isModalOpen, setIsModalOpen] = useState(false);
    const [selectedTask, setSelectedTask] = useState<Record<string, unknown> | null>(null);

    const fetchWorkload = useCallback(async () => {
        setLoading(true);
        setError(null);
        try {
            const params = { date: selectedDate };
            const res = await api.get("/performance/workload", { params });
            setData(res.data?.data || []);
        } catch (err: unknown) {
            const errorMsg = (err as { response?: { data?: { message?: string } } })?.response?.data?.message || "Failed to fetch workload data";
            setError(errorMsg);
        } finally {
            setLoading(false);
        }
    }, [selectedDate]);

    useEffect(() => {
        fetchWorkload();
    }, [fetchWorkload]);

    // Handle header click: toggle expand and fetch GET /performance/member/:userId?date=selectedDate
    const handleMemberHeaderClick = async (memberId: string) => {
        const isCurrentlyExpanded = expanded === memberId;
        if (isCurrentlyExpanded) {
            setExpanded(null);
            return;
        }
        setExpanded(memberId);

        setDetailsLoading(prev => ({ ...prev, [memberId]: true }));
        try {
            const res = await api.get(`/performance/member/${memberId}`, {
                params: { date: selectedDate }
            });
            setMemberDetails(prev => ({
                ...prev,
                [memberId]: {
                    tasks: res.data?.data || [],
                    totals: res.data?.totals || {
                        assignedMinutes: 0,
                        completedAllocatedMinutes: 0,
                        completedActualMinutes: 0,
                        remainingMinutes: 0
                    }
                }
            }));
        } catch (err) {
            console.error("Failed to fetch member task details:", err);
        } finally {
            setDetailsLoading(prev => ({ ...prev, [memberId]: false }));
        }
    };

    // Filter data by search query
    const filteredData = data.map(member => {
        const matchesSearch = member.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
            member.role.toLowerCase().includes(searchQuery.toLowerCase());

        if (!matchesSearch) return null;

        return member;
    }).filter(Boolean) as MemberWorkload[];

    // Fetch full task detail when clicking a task row
    const handleTaskClick = async (taskId: string) => {
        try {
            const { data } = await api.get(`/tasks/detail/${taskId}`);
            setSelectedTask((data.data || data) as Record<string, unknown>);
            setIsModalOpen(true);
        } catch {
            setSelectedTask(null);
        }
    };

    const displayDate = formatDateLabel(selectedDate);

    // Aggregate stats (always based on filtered for consistency)
    const totalTasks = filteredData.reduce((s, m) => s + (m.totalTasks || 0), 0);
    const totalCompleted = filteredData.reduce((s, m) => s + (m.completedTasks || 0), 0);
    const totalMinutes = filteredData.reduce((s, m) => s + (m.assignedMinutes || 0), 0);

    return (
        <div className="space-y-4">
            {/* Date Filter Card */}
            <div className="rounded-xl border border-border bg-card p-5">
                <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                    <div className="flex-1">
                        <div className="flex items-center gap-2 mb-1">
                            <CalendarDays className="h-4 w-4 text-foreground" />
                            <h3 className="text-base font-semibold text-foreground">Workload View</h3>
                        </div>
                        <p className="text-xs text-muted-foreground mb-3">
                            Select a date to view team workload and time efficiency.
                        </p>
                    </div>

                    <div className="flex flex-col sm:flex-row gap-3">
                        {/* Search Box */}
                        <div className="relative w-full sm:w-64">
                            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
                            <input
                                type="text"
                                placeholder="Search member..."
                                value={searchQuery}
                                onChange={(e) => setSearchQuery(e.target.value)}
                                className="w-full pl-9 pr-4 py-2 text-xs rounded-lg border border-border bg-background focus:outline-none focus:ring-1 focus:ring-primary transition-all"
                            />
                        </div>
                    </div>
                </div>

                <div className="h-px bg-border/50 my-4" />

                {/* Single day selection buttons and custom single date picker */}
                <div className="flex flex-wrap items-center gap-4 mb-3">
                    <div className="flex flex-wrap gap-2">
                        {DATE_FILTERS.map(opt => {
                            const dateVal = getDateForOffset(opt.offset);
                            const isActive = selectedDate === dateVal;
                            return (
                                <button
                                    key={opt.offset}
                                    onClick={() => {
                                        setSelectedDate(dateVal);
                                    }}
                                    className={`px-3 py-1.5 text-xs rounded-md border font-medium transition-colors ${isActive
                                        ? "bg-foreground text-background border-foreground"
                                        : "bg-background text-foreground border-border hover:border-foreground"
                                        }`}
                                >
                                    {opt.label}
                                </button>
                            );
                        })}
                    </div>

                    <div className="flex items-center gap-2">
                        <span className="text-xs text-muted-foreground">Choose date:</span>
                        <input
                            type="date"
                            value={selectedDate}
                            onChange={e => setSelectedDate(e.target.value)}
                            className="px-3 py-1.5 text-xs rounded-md border border-border bg-background text-foreground outline-none focus:ring-1 focus:ring-primary"
                        />
                    </div>
                </div>

                <p className="text-xs text-muted-foreground">
                    Showing: <span className="font-medium text-foreground">{displayDate}</span>
                </p>
            </div>

            {/* Aggregate Summary */}
            {!loading && filteredData.length > 0 && (
                <div className="grid grid-cols-2 lg:grid-cols-3 gap-4">
                    <div className="rounded-xl border border-border bg-card p-4">
                        <div className="flex items-center gap-2 mb-1">
                            <BarChart3 className="h-3.5 w-3.5 text-muted-foreground" />
                            <span className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider">Total Tasks</span>
                        </div>
                        <p className="text-2xl font-bold text-foreground">{totalTasks}</p>
                        <p className="text-[10px] text-muted-foreground">{totalCompleted} completed</p>
                    </div>
                    <div className="rounded-xl border border-border bg-card p-4">
                        <div className="flex items-center gap-2 mb-1">
                            <Clock className="h-3.5 w-3.5 text-muted-foreground" />
                            <span className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider">Total Estimated Work</span>
                        </div>
                        <p className="text-2xl font-bold text-foreground">{formatMinutes(totalMinutes)}</p>
                        <p className="text-[10px] text-muted-foreground">across {filteredData.filter(m => (m.totalTasks || 0) > 0).length} members</p>
                    </div>
                    <div className="rounded-xl border border-border bg-card p-4">
                        <div className="flex items-center gap-2 mb-1">
                            <CheckCircle2 className="h-3.5 w-3.5 text-muted-foreground" />
                            <span className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider">Completion</span>
                        </div>
                        <p className="text-2xl font-bold text-foreground">
                            {totalTasks > 0 ? Math.round((totalCompleted / totalTasks) * 100) : 0}%
                        </p>
                        <p className="text-[10px] text-muted-foreground">{totalCompleted}/{totalTasks} tasks</p>
                    </div>
                </div>
            )}

            {/* Loading */}
            {loading && (
                <div className="flex items-center justify-center py-16">
                    <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
                </div>
            )}

            {/* Error */}
            {error && (
                <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-600 flex items-center gap-2">
                    <AlertCircle className="h-4 w-4" />
                    {error}
                </div>
            )}

            {/* Empty state */}
            {!loading && !error && filteredData.length === 0 && (
                <div className="rounded-xl border border-border bg-card p-12 text-center">
                    <Search className="h-8 w-8 text-muted-foreground mx-auto mb-3 opacity-20" />
                    <p className="text-sm text-muted-foreground">No members found matching your search.</p>
                </div>
            )}

            {/* Member Cards */}
            {!loading && filteredData.map(m => {
                const isExpanded = expanded === m.id;
                const progressColor = getOccupancyColor(m.occupancyPercentage, m.isNonWorkingDay);
                const progressBg = getOccupancyBgColor(m.occupancyPercentage, m.isNonWorkingDay);

                // Bar width visual capping
                const barWidth = Math.min(m.occupancyPercentage, 100);

                return (
                   <div key={m.id} className="rounded-xl border border-border bg-card overflow-hidden">
                       {/* Header - Collapsed Member Summary View */}
                       <div
                           className="p-3 sm:p-5 cursor-pointer hover:bg-muted/20 transition-colors"
                           onClick={() => handleMemberHeaderClick(m.id)}
                       >
                           <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                               {/* Left: Name and Role */}
                               <div className="flex items-center gap-2 sm:gap-3 min-w-0 flex-shrink-0">
                                   <div className="h-8 w-8 sm:h-9 sm:w-9 rounded-full bg-muted flex items-center justify-center flex-shrink-0">
                                       <User className="h-3 w-3 sm:h-4 sm:w-4 text-muted-foreground" />
                                   </div>
                                   <div className="min-w-0">
                                       <p className="text-sm font-semibold text-foreground truncate">{m.name}</p>
                                       <p className="text-[10px] text-muted-foreground uppercase tracking-wider">{m.role}</p>
                                   </div>
                               </div>

                               {/* Center/Right: Metrics and Statuses Responsive Grid */}
                               <div className="flex-1 grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-4 text-xs items-center">
                                   {/* Tasks count */}
                                   <div>
                                       <p className="text-[9px] text-muted-foreground uppercase tracking-wider font-semibold">Tasks</p>
                                       <p className="font-bold text-foreground">{m.completedTasks}/{m.totalTasks}</p>
                                   </div>

                                   {/* Daily Capacity */}
                                   <div>
                                       <p className="text-[9px] text-muted-foreground uppercase tracking-wider font-semibold">Capacity</p>
                                       <p className="font-semibold text-foreground">{formatMinutes(m.dailyCapacityMinutes)}</p>
                                   </div>

                                   {/* Assigned time */}
                                   <div>
                                       <p className="text-[9px] text-muted-foreground uppercase tracking-wider font-semibold">Assigned</p>
                                       <p className="font-semibold text-foreground">{formatMinutes(m.assignedMinutes)}</p>
                                   </div>

                                   {/* Remaining time */}
                                   <div>
                                       <p className="text-[9px] text-muted-foreground uppercase tracking-wider font-semibold">Remaining</p>
                                       <p className="font-semibold text-foreground">{formatMinutes(m.remainingMinutes)}</p>
                                   </div>

                                   {/* Completed allocated */}
                                   <div>
                                       <p className="text-[9px] text-muted-foreground uppercase tracking-wider font-semibold">Completed</p>
                                       <p className="font-semibold text-foreground">{formatMinutes(m.completedAllocatedMinutes)}</p>
                                   </div>

                                   {/* Completed actual */}
                                   <div>
                                       <p className="text-[9px] text-muted-foreground uppercase tracking-wider font-semibold">Actual</p>
                                       <p className="font-semibold text-foreground">{formatMinutes(m.completedActualMinutes)}</p>
                                   </div>

                                   {/* Occupancy bar / Overload */}
                                   <div className="min-w-[100px]">
                                       <div className="flex items-center justify-between mb-1 text-[9px]">
                                           <span className="text-muted-foreground">Occupancy</span>
                                           <span className="font-bold text-foreground">{m.occupancyPercentage}%</span>
                                       </div>
                                       <div className={`h-1.5 rounded-full ${progressBg} overflow-hidden`}>
                                           <div
                                               className={`h-full rounded-full ${progressColor} transition-all duration-500`}
                                               style={{ width: `${barWidth}%` }}
                                           />
                                       </div>
                                   </div>

                                   {/* Status Chips */}
                                   <div className="flex flex-wrap gap-1 lg:justify-end min-w-[120px]">
                                       {/* Status chip */}
                                       <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[9px] font-semibold border ${
                                           m.workloadStatus === "DELAYED" ? "bg-red-100 text-red-700 border-red-200" :
                                           m.workloadStatus === "BEHIND" ? "bg-orange-100 text-orange-700 border-orange-200" :
                                           m.workloadStatus === "AHEAD" ? "bg-emerald-100 text-emerald-700 border-emerald-200" :
                                           m.workloadStatus === "ON_TIME" ? "bg-blue-100 text-blue-700 border-blue-200" :
                                           "bg-slate-100 text-slate-600 border-slate-200"
                                       }`}>
                                           {STATUS_MAP[m.workloadStatus] || m.workloadStatus}
                                       </span>

                                       {/* Overloaded chip */}
                                       {m.occupancyPercentage > 100 && (
                                           <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[9px] font-bold bg-red-100 text-red-700 border border-red-200">
                                               Overloaded
                                           </span>
                                       )}

                                       {/* Non-working day chip */}
                                       {m.isNonWorkingDay && (
                                           <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[9px] font-medium bg-slate-100 text-slate-600 border border-slate-200">
                                               Non-working day
                                           </span>
                                       )}
                                   </div>
                               </div>

                               {/* Expand Icon */}
                               <div className="flex items-center justify-end flex-shrink-0">
                                   {isExpanded
                                       ? <ChevronUp className="h-4 w-4 text-muted-foreground" />
                                       : <ChevronDown className="h-4 w-4 text-muted-foreground" />
                                   }
                               </div>
                           </div>
                       </div>

                       {/* Expanded section */}
                       {isExpanded && (
                           <div className="border-t border-border">
                               {/* Task list details */}
                               {detailsLoading[m.id] ? (
                                   <div className="flex items-center justify-center py-8">
                                       <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
                                       <span className="ml-2 text-xs text-muted-foreground">Loading member tasks...</span>
                                   </div>
                               ) : (
                                   <>
                                       {(!memberDetails[m.id] || memberDetails[m.id].tasks.length === 0) ? (
                                           <div className="px-3 sm:px-5 py-6 text-center text-xs text-muted-foreground">
                                               No tasks assigned on this day.
                                           </div>
                                       ) : (
                                           <>
                                               {/* Mobile Task Detail Cards */}
                                               <div className="sm:hidden">
                                                   {memberDetails[m.id].tasks.map((t) => {
                                                       const isOverdue = t.due_date && new Date(t.due_date) < new Date() && !["COMPLETED", "APPROVED"].includes(t.status?.toUpperCase());
                                                       return (
                                                           <div
                                                               key={t.id}
                                                               className={`border-b border-border/50 p-3 cursor-pointer hover:bg-muted/20 transition-colors ${isOverdue ? "bg-red-50/30" : ""}`}
                                                               onClick={() => handleTaskClick(t.id)}
                                                           >
                                                               <div className="flex items-start justify-between mb-2">
                                                                   <div className="flex-1 min-w-0">
                                                                       <div className="flex items-center gap-2 mb-1">
                                                                           <p className="font-medium text-foreground text-sm truncate">{t.title}</p>
                                                                           <span className={`inline-flex items-center px-1.5 py-0.5 rounded text-[9px] font-semibold ${
                                                                               t.is_manual
                                                                                   ? "bg-amber-100 text-amber-700 border border-amber-200"
                                                                                   : "bg-blue-100 text-blue-700 border border-blue-200"
                                                                           }`}>
                                                                               {t.is_manual ? "Manual" : "Workflow"}
                                                                           </span>
                                                                       </div>
                                                                       {t.client !== "—" && (
                                                                           <p className="text-[10px] text-muted-foreground">{t.client}</p>
                                                                       )}
                                                                       <p className="text-xs text-primary font-medium truncate">{t.instance}</p>
                                                                   </div>
                                                                   <div className="ml-2 flex-shrink-0">
                                                                       {getStatusBadge(t.status)}
                                                                   </div>
                                                               </div>

                                                               <div className="grid grid-cols-2 gap-2 text-xs">
                                                                   <div>
                                                                       <span className="text-muted-foreground">Est:</span>
                                                                       <span className="ml-1 font-mono">
                                                                           {t.estimated_minutes > 0 ? formatMinutes(t.estimated_minutes) : "—"}
                                                                       </span>
                                                                   </div>
                                                                   <div>
                                                                       <span className="text-muted-foreground">Actual:</span>
                                                                       <span className="ml-1 font-mono">
                                                                           {t.actual_minutes > 0 ? formatMinutes(t.actual_minutes) : "—"}
                                                                       </span>
                                                                   </div>
                                                                   <div>
                                                                       <span className="text-muted-foreground">Due:</span>
                                                                       <span className="ml-1">
                                                                           {t.due_date ? new Date(t.due_date).toLocaleTimeString("en-US", {hour: '2-digit', minute:'2-digit'}) : "—"}
                                                                       </span>
                                                                   </div>
                                                               </div>
                                                           </div>
                                                       );
                                                   })}
                                               </div>

                                               {/* Desktop Task Details Table */}
                                               <div className="hidden sm:block overflow-x-auto">
                                                   <table className="w-full text-xs">
                                                       <thead>
                                                           <tr className="border-b border-border bg-muted/10">
                                                               <th className="text-left py-2.5 px-5 font-medium text-muted-foreground">Task</th>
                                                               <th className="text-left py-2.5 px-3 font-medium text-muted-foreground">Source</th>
                                                               <th className="text-left py-2.5 px-3 font-medium text-muted-foreground">Instance</th>
                                                               <th className="text-left py-2.5 px-3 font-medium text-muted-foreground">Status</th>
                                                               <th className="text-right py-2.5 px-3 font-medium text-muted-foreground">Estimated</th>
                                                               <th className="text-right py-2.5 px-3 font-medium text-muted-foreground">Actual</th>
                                                               <th className="text-left py-2.5 px-5 font-medium text-muted-foreground">Due Date</th>
                                                           </tr>
                                                       </thead>
                                                       <tbody>
                                                           {memberDetails[m.id].tasks.map((t) => {
                                                               const isOverdue = t.due_date && new Date(t.due_date) < new Date() && !["COMPLETED", "APPROVED"].includes(t.status?.toUpperCase());
                                                               return (
                                                                   <tr
                                                                       key={t.id}
                                                                       className={`border-b border-border/50 hover:bg-muted/20 transition-colors cursor-pointer ${isOverdue ? "bg-red-50/30" : ""}`}
                                                                       onClick={() => handleTaskClick(t.id)}
                                                                   >
                                                                       <td className="py-3 px-5">
                                                                           <p className="font-medium text-foreground truncate max-w-[200px]">{t.title}</p>
                                                                           {t.client !== "—" && (
                                                                               <p className="text-[10px] text-muted-foreground">{t.client}</p>
                                                                           )}
                                                                       </td>
                                                                       <td className="py-3 px-3">
                                                                           <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold border ${
                                                                               t.is_manual
                                                                                   ? "bg-amber-100 text-amber-700 border-amber-200"
                                                                                   : "bg-blue-100 text-blue-700 border-blue-200"
                                                                           }`}>
                                                                               {t.is_manual ? "Manual" : "Workflow"}
                                                                           </span>
                                                                       </td>
                                                                       <td className="py-3 px-3 text-primary font-medium truncate max-w-[120px]">{t.instance}</td>
                                                                       <td className="py-3 px-3">{getStatusBadge(t.status)}</td>
                                                                       <td className="py-3 px-3 text-right text-muted-foreground font-mono">
                                                                           {t.estimated_minutes > 0 ? formatMinutes(t.estimated_minutes) : "—"}
                                                                       </td>
                                                                       <td className="py-3 px-3 text-right text-muted-foreground font-mono font-bold">
                                                                           {t.actual_minutes > 0 ? formatMinutes(t.actual_minutes) : "—"}
                                                                       </td>
                                                                       <td className="py-3 px-5 text-muted-foreground">
                                                                           {t.due_date ? new Date(t.due_date).toLocaleTimeString("en-US", {hour: '2-digit', minute:'2-digit', second: '2-digit'}) : "—"}
                                                                       </td>
                                                                   </tr>
                                                               );
                                                           })}
                                                       </tbody>
                                                   </table>
                                               </div>

                                               {/* Totals Section */}
                                               <div className="bg-muted/10 p-3 sm:px-5 flex justify-end text-xs font-semibold gap-4 border-t border-border">
                                                   <span>Assigned: <span className="text-foreground">{formatMinutes(memberDetails[m.id].totals.assignedMinutes)}</span></span>
                                                   <span>Remaining: <span className="text-foreground">{formatMinutes(memberDetails[m.id].totals.remainingMinutes)}</span></span>
                                                   <span>Allocated: <span className="text-foreground">{formatMinutes(memberDetails[m.id].totals.completedAllocatedMinutes)}</span></span>
                                                   <span>Actual: <span className="text-primary">{formatMinutes(memberDetails[m.id].totals.completedActualMinutes)}</span></span>
                                               </div>
                                           </>
                                       )}
                                   </>
                               )}
                           </div>
                       )}
                   </div>
                );
            })}

            {/* Task Detail Modal */}
            <TaskModal
                isModalOpen={isModalOpen}
                setIsModalOpen={(open: boolean) => {
                    setIsModalOpen(open);
                    if (!open) setSelectedTask(null);
                }}
                selectedTask={selectedTask}
            />
        </div>
    );
}
