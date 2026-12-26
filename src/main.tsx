import {Studio,CreateBook} from "./map/studio"
import {MaterialsPage,PublicProject} from "./materials"
import { Mods } from "./mods";
import { ReleasePage } from "./release";
import { Connect } from "./connect";
import { account, connect } from "./cloud";
import { Access } from "./access";
import {
  QueryClient,
  QueryClientProvider,
  useQueryClient,
} from "@tanstack/react-query";
import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  BrowserRouter,
  HashRouter,
  Navigate,
  Route,
  Routes,
} from "react-router-dom";
import { SIGNED_OUT_EVENT, signedOut, useMe, useServerInfo } from "./api";
import "./index.css";
import { IntegrationsPage } from "./github-page";
import { HubPage } from "./hub-page";
import { Feed } from "./feed";
import { ProfilePage, SettingsPage } from "./pages";
import {
  NewProjectPage,
  ProjectFilesPage,
  ProjectImportPage,
  ProjectOverviewPage,
  ProjectSettingsPage,
  ProjectsPage,
} from "./project-pages";
import { Showcase, MapDemoPage, MapIndexPage, ProjectMapPage } from "./map/map-page";
import { CodeIndexPage, CodePage } from "./code/code-page";
import { DocsPage } from "./code/docs";
import { AgentsPage } from "./agents-page";
import { TaskNewPage, TaskPage, TasksPage } from "./tasks/tasks";
import { AppShell } from "./shell";
import { Alert, Logo, PreviewRibbon } from "./ui";
import { installZoomGuard } from "./zoom-guard";

const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
});

function App() {
  const info = useServerInfo().data;
  return (
    <>
      <Screens />
      <PreviewRibbon info={info} />
    </>
  );
}

function Screens() {
  const me = useMe();
  if (me.isPending) {
    return (
      <div className="grid min-h-dvh place-items-center">
        <span className="animate-pulse">
          <Logo size={56} />
        </span>
      </div>
    );
  }
  if (me.isError) {
    return (
      <div className="mx-auto max-w-sm px-4 py-24">
        <Alert>
          Не удалось связаться с сервером Atlas. Обновите страницу чуть позже.
        </Alert>
      </div>
    );
  }
  const user = me.data;
  if (!user) return <Alert>Доступ закрыт</Alert>;

  return (
    <Routes>
      <Route element={<AppShell user={user} />}>
        <Route index element={<Feed user={user} />} />
        <Route path="saved" element={<Feed key="saved" user={user} saved />} />
        <Route path="profile" element={<Feed key="profile" user={user} own />} />
        <Route path="profile/edit" element={<ProfilePage user={user} />} />
        <Route path="access" element={<Access />} />{" "}
        <Route path="author/:handle" element={<Feed key="author" user={user} />} />
        <Route path="mods" element={<Mods />} />
        <Route path="settings" element={<SettingsPage user={user} />} />
        <Route path="notebook/new" element={<CreateBook/>}/>
        <Route path="projects/:id/book" element={<Studio/>}/>
        <Route path="public/:id" element={<PublicProject/>}/>
        <Route path="projects/:id/materials" element={<MaterialsPage/>}/>
        <Route path="projects" element={<ProjectsPage />} />
        <Route path="projects/new" element={<NewProjectPage />} />
        <Route path="projects/:id" element={<ProjectOverviewPage />} />
        <Route path="projects/:id/files" element={<ProjectFilesPage />} />
        <Route path="projects/:id/import" element={<ProjectImportPage />} />
        <Route path="projects/:id/settings" element={<ProjectSettingsPage />} />
        {account && (
          <Route path="projects/:id/release" element={<ReleasePage />} />
        )}
        <Route path="projects/:id/map" element={<ProjectMapPage />} />
        <Route path="projects/:id/code/:file" element={<CodePage />} />
        <Route path="projects/:id/docs" element={<DocsPage />} />
        <Route path="code" element={<CodeIndexPage />} />
        <Route
          path="agents"
          element={import.meta.env.VITE_LOCAL ? <Connect /> : <AgentsPage />}
        />
        <Route path="tasks" element={<TasksPage />} />
        <Route path="tasks/new" element={<TaskNewPage />} />
        <Route path="tasks/:task" element={<TaskPage />} />
        {import.meta.env.VITE_LOCAL && <Route path="showcase" element={<Showcase />} />}
        <Route path="map" element={<MapIndexPage />} />
        {/* Test data for the map engine: development builds, or a build made with VITE_MAP_DEMO for measurements. */}
        {(import.meta.env.DEV || import.meta.env.VITE_MAP_DEMO) && (
          <Route path="map-demo" element={<MapDemoPage />} />
        )}
        <Route path="hub" element={import.meta.env.VITE_LOCAL?<ProjectsPage/>:<HubPage />} />
        <Route path="settings/integrations" element={<IntegrationsPage />} />
        {/* Old address of the GitHub page (stage 2 drafts): keep the ?connected / ?error result */}
        <Route
          path="github"
          element={
            <Navigate
              to={{
                pathname: "/settings/integrations",
                search: location.search,
              }}
              replace
            />
          }
        />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}

installZoomGuard();

const Router = import.meta.env.VITE_LOCAL ? HashRouter : BrowserRouter;
connect()
  .catch(() => {})
  .finally(() =>
    createRoot(document.getElementById("root")!).render(
      <StrictMode>
        <QueryClientProvider client={queryClient}>
          <Router>
            <App />
          </Router>
        </QueryClientProvider>
      </StrictMode>,
    ),
  );
