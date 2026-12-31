import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { PortalThemeProvider } from "./ui/PortalThemeProvider";
import { ToastProvider } from "./ui/ToastProvider";
import { AuthProvider } from "./auth/AuthProvider";
import { OrgProvider } from "./auth/OrgProvider";
import { AuthRoute, ProtectedRoute } from "./auth/ProtectedRoute";
import { LoginPage } from "./auth/LoginPage";
import { SignUpPage } from "./auth/SignUpPage";
import { PasswordResetPage } from "./auth/PasswordResetPage";
import { CLIAuthPage } from "./auth/CLIAuthPage";
import { ChoosePasswordPage } from "./auth/ChoosePasswordPage";
import { AuthorizePage } from "./auth/AuthorizePage";
import { AppShell } from "./components/layout/AppShell";
import { DashboardPage } from "./pages/DashboardPage";
import { TeamPage } from "./pages/TeamPage";
import { MemberSecretsPage } from "./pages/MemberSecretsPage";
import { AddPeoplePage } from "./pages/AddPeoplePage";
import { GroupsPage } from "./pages/GroupsPage";
import { GroupDetailPage } from "./pages/GroupDetailPage";
import { NewGroupPage } from "./pages/NewGroupPage";
import { EditGroupPage } from "./pages/EditGroupPage";
import { MoveIntoGroupPage } from "./pages/MoveIntoGroupPage";
import { CopyGroupPage } from "./pages/CopyGroupPage";
import { NewEntryPage } from "./pages/NewEntryPage";
import { EditEntryPage } from "./pages/EditEntryPage";
import { EditNodePage } from "./pages/EditNodePage";
import { CompliancePage } from "./pages/CompliancePage";
import { HoldPage } from "./pages/HoldPage";
import { NewDataRequestPage } from "./pages/NewDataRequestPage";
import { SettingsPage } from "./pages/SettingsPage";
import { NewApiKeyPage } from "./pages/NewApiKeyPage";
import { SecretPage } from "./pages/SecretPage";
import { SuperAdminsPage } from "./pages/SuperAdminsPage";
import { AddSuperAdminPage } from "./pages/AddSuperAdminPage";
import { OrganisationsPage } from "./pages/OrganisationsPage";
import { NewOrganisationPage } from "./pages/NewOrganisationPage";
import { OrganisationPage } from "./pages/OrganisationPage";
import { PlatformClientPage } from "./pages/PlatformClientPage";
import { PlatformPage } from "./pages/PlatformPage";
import { WelcomePage } from "./pages/WelcomePage";
import { AppsPage } from "./pages/AppsPage";
import { AppDetailPage } from "./pages/AppDetailPage";
import { RegisterAppPage } from "./pages/RegisterAppPage";
import { ModelsPage } from "./pages/ModelsPage";
import { CloudWorkspacesPage } from "./pages/CloudWorkspacesPage";
import { VmProfilePage } from "./pages/VmProfilePage";
import { NewConnectionPage } from "./pages/NewConnectionPage";
import { ModelsAndLimitsPage } from "./pages/ModelsAndLimitsPage";
import { ModelSettingsPage } from "./pages/ModelSettingsPage";
import { ServerCommandsPage } from "./pages/ServerCommandsPage";
import { MovedTo } from "./components/layout/MovedTo";
import { ExtensionsPage } from "./pages/ExtensionsPage";
import { ExtensionDetailPage } from "./pages/ExtensionDetailPage";
import { ServerExtensionsPage } from "./pages/ServerExtensionsPage";
import { ServerExtensionPage } from "./pages/ServerExtensionPage";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      retry: 1,
    },
  },
});

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <PortalThemeProvider>
        <ToastProvider>
          <AuthProvider>
            <OrgProvider>
              <BrowserRouter>
                <Routes>
                  {/* The portal opens on its dashboard; someone signed
                  out is sent on to sign in. The public site — landing
                  page and documentation — is a separate repository
                  (igni-site) served at igni.sh, and the
                  sidebar links to its documentation there. */}
                  <Route index element={<Navigate to="/dashboard" replace />} />
                  <Route path="/login" element={<LoginPage />} />
                  <Route path="/signup" element={<SignUpPage />} />
                  <Route
                    path="/reset-password"
                    element={<PasswordResetPage />}
                  />
                  <Route element={<AuthRoute />}>
                    <Route path="cli-auth" element={<CLIAuthPage />} />
                    <Route path="choose-password" element={<ChoosePasswordPage />} />
                    {/* Signing a person in to a registered service —
                    igni's OAuth authorization endpoint. AuthRoute, not
                    ProtectedRoute, so a signed-out visitor comes back
                    here with the request's query intact. */}
                    <Route path="authorize" element={<AuthorizePage />} />
                  </Route>
                  <Route element={<ProtectedRoute />}>
                    <Route element={<AppShell />}>
                      <Route path="dashboard" element={<DashboardPage />} />
                      <Route path="team" element={<TeamPage />} />
                      <Route path="team/add" element={<AddPeoplePage />} />
                      <Route path="team/:userId/secrets" element={<MemberSecretsPage />} />
                      <Route path="team/:userId/secrets/new" element={<SecretPage scope="member" />} />
                      <Route path="team/:userId/secrets/:name" element={<SecretPage scope="member" />} />
                      <Route path="groups" element={<GroupsPage />} />
                      <Route path="groups/new" element={<NewGroupPage />} />
                      <Route path="groups/:id" element={<GroupDetailPage />} />
                      <Route path="groups/:id/people/add" element={<MoveIntoGroupPage />} />
                      <Route path="groups/:id/copy" element={<CopyGroupPage />} />
                      <Route path="groups/:id/secrets/new" element={<SecretPage scope="group" />} />
                      <Route path="groups/:id/secrets/:name" element={<SecretPage scope="group" />} />
                      <Route
                        path="groups/:id/edit"
                        element={<EditGroupPage />}
                      />
                      <Route
                        path="groups/:id/entries/new"
                        element={<NewEntryPage />}
                      />
                      <Route
                        path="groups/:id/entries/:entryId/edit"
                        element={<EditEntryPage />}
                      />
                      <Route path="apps" element={<AppsPage />} />
                      <Route path="apps/new" element={<RegisterAppPage />} />
                      <Route path="apps/:appId" element={<AppDetailPage />} />
                      <Route path="apps/:appId/secrets/new" element={<SecretPage scope="app" />} />
                      <Route path="apps/:appId/secrets/:name" element={<SecretPage scope="app" />} />
                      {/* The organisation's offer and its own decision on each; the server's registrations are under services/. */}
                      <Route path="extensions" element={<ExtensionsPage />} />
                      <Route path="extensions/:clientId" element={<ExtensionDetailPage />} />
                      <Route path="cloud-workspaces" element={<CloudWorkspacesPage />} />
                      <Route path="cloud-workspaces/secrets/new" element={<SecretPage scope="organisation" />} />
                      <Route path="cloud-workspaces/secrets/:name" element={<SecretPage scope="organisation" />} />
                      <Route path="cloud-workspaces/profiles/new" element={<VmProfilePage />} />
                      <Route path="cloud-workspaces/profiles/:id" element={<VmProfilePage />} />
                      <Route path="cloud-workspaces/profiles/:id/secrets/new" element={<SecretPage scope="profile" />} />
                      <Route path="cloud-workspaces/profiles/:id/secrets/:name" element={<SecretPage scope="profile" />} />
                      {/* Old addresses keep working, landing on the page and tab they became: e2e, docs and the desktop app link to them. */}
                      <Route path="vm-profiles" element={<MovedTo to="/cloud-workspaces" tab="profiles" />} />
                      <Route path="vm-commands" element={<MovedTo to="/cloud-workspaces" tab="commands" />} />
                      <Route path="vm-credentials" element={<MovedTo to="/cloud-workspaces" tab="access" />} />
                      <Route path="cloud-limits" element={<MovedTo to="/inference" tab="limits" />} />
                      <Route path="agent-limits" element={<MovedTo to="/groups" tab="limits" />} />
                      <Route path="run-limits" element={<MovedTo to="/groups" tab="limits" />} />
                      <Route path="api-keys" element={<MovedTo to="/settings" tab="keys" />} />
                      <Route path="erasures" element={<MovedTo to="/compliance" tab="retention" />} />
                      <Route path="licence" element={<MovedTo to="/services" tab="licence" />} />
                      <Route path="compliance" element={<CompliancePage />} />
                      <Route path="compliance/retention/hold/:kind/:producerId" element={<HoldPage />} />
                      <Route path="compliance/requests/new" element={<NewDataRequestPage />} />
                      <Route path="models" element={<ModelsPage />} />
                      <Route path="inference" element={<ModelsAndLimitsPage />} />
                      <Route path="inference/nodes/new" element={<NewConnectionPage />} />
                      <Route
                        path="inference/nodes/:nodeId/edit"
                        element={<EditNodePage />}
                      />
                      <Route
                        path="inference/nodes/:nodeId/models/:model"
                        element={<ModelSettingsPage />}
                      />
                      <Route path="settings" element={<SettingsPage />} />
                      <Route path="settings/keys/new" element={<NewApiKeyPage />} />
                      <Route path="settings/secrets/new" element={<SecretPage scope="mine" />} />
                      <Route path="settings/secrets/:name" element={<SecretPage scope="mine" />} />
                      <Route path="super-admins" element={<SuperAdminsPage />} />
                      <Route path="super-admins/add" element={<AddSuperAdminPage />} />
                      <Route path="organisations" element={<OrganisationsPage />} />
                      <Route path="organisations/new" element={<NewOrganisationPage />} />
                      <Route path="organisations/:orgId" element={<OrganisationPage />} />
                      {/* Server › All extensions: registrations, approval for every organisation, priority and licence. */}
                      <Route path="services" element={<ServerExtensionsPage />} />
                      {/* A platform client opened here is sent on to platform/ by the page itself, once it knows the kind. */}
                      <Route path="services/:clientId" element={<ServerExtensionPage />} />
                      <Route path="server-commands" element={<ServerCommandsPage />} />
                      <Route path="platform" element={<PlatformPage />} />
                      <Route path="platform/:clientId" element={<PlatformClientPage />} />
                      <Route path="welcome" element={<WelcomePage />} />
                    </Route>
                  </Route>
                  {/* The portal build had no catch-all, so a stale or
                  mistyped URL rendered a blank page — which reads as
                  an outage rather than a wrong address. `/dashboard`
                  rather than `/`, because anyone reaching a portal URL
                  is signed in or about to be. */}
                  <Route path="*" element={<Navigate to="/dashboard" replace />} />
                </Routes>
              </BrowserRouter>
            </OrgProvider>
          </AuthProvider>
        </ToastProvider>
      </PortalThemeProvider>
    </QueryClientProvider>
  );
}
