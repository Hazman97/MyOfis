import { createRouter, createWebHistory } from "vue-router";
import { api } from "./api/http.ts";
import { me } from "./me.ts";

export const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: "/login", name: "login", component: () => import("./views/LoginView.vue"), meta: { public: true } },
    { path: "/", name: "dashboard", component: () => import("./views/DashboardView.vue") },
    { path: "/jobs/new", name: "new-job", component: () => import("./views/NewJobView.vue") },
    { path: "/jobs/:id", name: "job", component: () => import("./views/JobView.vue"), props: true },
    { path: "/runs/:id", name: "run", component: () => import("./views/RunView.vue"), props: true },
    { path: "/approvals", name: "approvals", component: () => import("./views/ApprovalsView.vue") },
    { path: "/drafts", name: "drafts", component: () => import("./views/DraftsView.vue") },
    { path: "/post", name: "quick-post", component: () => import("./views/QuickPostView.vue") },
    { path: "/kutipan", name: "kutipan", component: () => import("./views/KutipanView.vue") },
    { path: "/booth", name: "booth", component: () => import("./views/BoothView.vue") },
    { path: "/chat", name: "chat", component: () => import("./views/ChatView.vue") },
    { path: "/replay", name: "replay", component: () => import("./views/ReplayView.vue") },
    { path: "/agents", name: "agents", component: () => import("./views/AgentsView.vue") },
    { path: "/schedules", name: "schedules", component: () => import("./views/SchedulesView.vue") },
    { path: "/skills", name: "skills", component: () => import("./views/SkillsView.vue") },
    { path: "/projects", name: "projects", component: () => import("./views/ProjectsView.vue") },
    { path: "/studio", name: "studio-home", component: () => import("./views/VideoStudioHomeView.vue") },
    { path: "/explainer", name: "explainer", component: () => import("./views/ExplainerView.vue") },
    { path: "/photos", name: "photos", component: () => import("./views/PhotosView.vue") },
    { path: "/learn", name: "learn", component: () => import("./views/learn/LearnHomeView.vue") },
    { path: "/learn/review", name: "learn-review", component: () => import("./views/learn/ReviewView.vue") },
    { path: "/learn/tools", name: "learn-tools", component: () => import("./views/learn/LearnToolsView.vue") },
    { path: "/learn/:track/:lessonId", name: "learn-lesson", component: () => import("./views/learn/LessonView.vue"), props: true },
    { path: "/video-hd", name: "video-hd", component: () => import("./views/VideoHdView.vue") },
    { path: "/planner", name: "planner", component: () => import("./views/GridPlannerView.vue") },
    { path: "/design", name: "design-studio", component: () => import("./views/DesignStudioView.vue") },
    { path: "/tiktok-hd", redirect: "/video-hd?target=tiktok" },
    { path: "/clip-factory", name: "clip-factory", component: () => import("./views/ClipFactoryView.vue") },
    { path: "/studio/:id", name: "studio", component: () => import("./views/VideoStudioView.vue"), props: true },
    { path: "/rooms", name: "rooms", component: () => import("./views/RoomsView.vue") },
    { path: "/members", name: "members", component: () => import("./views/MembersView.vue") },
    { path: "/system", name: "system", component: () => import("./views/SystemView.vue") },
    { path: "/health", name: "health", component: () => import("./views/HealthView.vue") },
    { path: "/health/flows", name: "flow-health", component: () => import("./views/FlowHealthView.vue") },
    { path: "/services", name: "services", component: () => import("./views/ServicesView.vue") },
    { path: "/manual", name: "manual", component: () => import("./views/ManualView.vue") },
    { path: "/runners", name: "runners", component: () => import("./views/RunnersView.vue") },
    { path: "/settings/providers", name: "providers", component: () => import("./views/ProvidersView.vue") },
    { path: "/settings/integrations", name: "integrations", component: () => import("./views/IntegrationsView.vue") },
    { path: "/settings/storage", name: "storage", component: () => import("./views/StorageView.vue") },
    { path: "/settings/social", name: "social-accounts", component: () => import("./views/SocialAccountsView.vue") },
    { path: "/settings", redirect: "/settings/providers" },
    { path: "/:pathMatch(.*)*", redirect: "/" },
  ],
});

let authChecked = false;

router.beforeEach(async (to) => {
  if (to.meta.public || authChecked) return true;
  try {
    const m = await api.me();
    me.value = { email: m.email, name: m.name, role: m.role, workspace_id: m.workspace_id, home_workspace_id: m.home_workspace_id };
    authChecked = true;
    return true;
  } catch {
    return { name: "login", query: { next: to.fullPath } };
  }
});

export const resetAuthCheck = () => {
  authChecked = false;
};
