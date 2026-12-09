import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Navigate, Route, Routes, useLocation } from "react-router-dom";
import { Toaster } from "sonner";
import { RequireAuth } from "@/components/auth/RequireAuth";
import { RequireFeature } from "@/components/auth/RequireFeature";
import { AppLayout } from "@/components/layout/AppLayout";
import Auth from "@/pages/Auth";
import Agenda from "@/pages/scheduling/Agenda";
import ClinicSettings from "@/pages/scheduling/ClinicSettings";
import Patients from "@/pages/scheduling/Patients";
import Professionals from "@/pages/scheduling/Professionals";
import Procedures from "@/pages/scheduling/Procedures";
import PublicSmartHub from "@/pages/smart-hub/PublicSmartHub";
import SmartHubDashboard from "@/pages/smart-hub/SmartHubDashboard";
import SmartHubEditor from "@/pages/smart-hub/SmartHubEditor";
import SmartHubTemplates from "@/pages/smart-hub/SmartHubTemplates";
import SmartHubButtons from "@/pages/smart-hub/SmartHubButtons";
import SmartHubAnalytics from "@/pages/smart-hub/SmartHubAnalytics";
import SmartHubSettings from "@/pages/smart-hub/SmartHubSettings";
import SmartHubDomain from "@/pages/smart-hub/SmartHubDomain";
import SmartHubPreview from "@/pages/smart-hub/SmartHubPreview";
import SmartHubForms from "@/pages/smart-hub/SmartHubForms";
import PublicHubForm from "@/pages/smart-hub/PublicHubForm";
import Crm from "@/pages/Crm";
import Integrations from "@/pages/Integrations";
import WhatsAppConnection from "@/pages/WhatsAppConnection";
import SetPassword from "@/pages/SetPassword";
import SuperAdmin from "@/pages/admin/SuperAdmin";
import { MarketingCrm, MarketingCampaigns, MarketingLandingPages, MarketingAnalytics } from "@/pages/marketing/MarketingPlaceholders";
import { useAccessStatus } from "@/hooks/useAccessStatus";
import { AuthProvider } from "@/hooks/useAuth";
import { useClinicSettings } from "@/hooks/useClinicSettings";
import { usePermissions } from "@/hooks/usePermissions";
import { ACCESS_TABS } from "@/lib/accessTabs";

const queryClient = new QueryClient();

function Home() {
  const { isConfigured } = useClinicSettings();
  const { isSuperAdmin, viewingClinic } = useAccessStatus();
  const { can, isLoading } = usePermissions();
  if (isSuperAdmin && !viewingClinic) return <Navigate to="/admin" replace />;
  if (isLoading) return null;
  if (!isConfigured && can('configuracoes', 'can_view')) return <Navigate to="/configuracoes" replace />;
  const first = ACCESS_TABS.find((tab) => tab.id !== 'pagamento' && can(tab.id, 'can_view'));
  if (first) return <Navigate to={first.path} replace />;
  return (
    <AppLayout title="Sem acesso">
      <p className="text-sm text-muted-foreground">O administrador não liberou nenhuma aba para este usuário.</p>
    </AppLayout>
  );
}

function AuthErrorRedirect() {
  const location = useLocation();
  if (location.pathname === '/definir-senha') return null;
  const hash = window.location.hash.replace(/^#/, '');
  if (!hash.includes('error=')) return null;
  return <Navigate to={{ pathname: '/definir-senha', hash }} replace />;
}

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <BrowserRouter>
          <AuthErrorRedirect />
          <Routes>
            <Route path="/login" element={<Auth />} />
            <Route path="/hub/:slug" element={<PublicSmartHub />} />
            <Route path="/hub/:slug/formulario/:form" element={<PublicHubForm />} />
            <Route path="/definir-senha" element={<SetPassword />} />
            <Route element={<RequireAuth />}>
              <Route path="/" element={<Home />} />
              <Route path="/admin" element={<SuperAdmin />} />
              <Route element={<RequireFeature feature="agenda" />}>
                <Route path="/agenda" element={<Agenda />} />
              </Route>
              <Route element={<RequireFeature feature="pacientes" />}>
                <Route path="/pacientes" element={<Patients />} />
              </Route>
              <Route element={<RequireFeature feature="profissionais" />}>
                <Route path="/profissionais" element={<Professionals />} />
              </Route>
              <Route element={<RequireFeature feature="procedimentos" />}>
                <Route path="/procedimentos" element={<Procedures />} />
              </Route>
              <Route element={<RequireFeature feature="configuracoes" />}>
                <Route path="/configuracoes" element={<ClinicSettings />} />
              </Route>
              <Route path="/dashboard" element={<Navigate to="/smart-hub/dashboard" replace />} />
              <Route path="/smart-hub" element={<Navigate to="/smart-hub/dashboard" replace />} />
              <Route element={<RequireFeature feature="smart_hub" />}>
                <Route path="/smart-hub/dashboard" element={<SmartHubDashboard />} />
                <Route path="/smart-hub/previa" element={<SmartHubPreview />} />
                <Route path="/smart-hub/paginas" element={<SmartHubEditor />} />
                <Route path="/smart-hub/templates" element={<SmartHubTemplates />} />
                <Route path="/smart-hub/botoes" element={<SmartHubButtons />} />
                <Route path="/smart-hub/formularios" element={<SmartHubForms />} />
                <Route path="/smart-hub/analytics" element={<SmartHubAnalytics />} />
                <Route path="/smart-hub/configuracoes" element={<SmartHubSettings />} />
                <Route path="/smart-hub/dominio" element={<SmartHubDomain />} />
              </Route>
              <Route element={<RequireFeature feature="crm" />}>
                <Route path="/kanban" element={<Crm />} />
              </Route>
              <Route path="/crm" element={<Navigate to="/kanban" replace />} />
              <Route path="/integracoes" element={<Integrations />} />
              <Route element={<RequireFeature feature="whatsapp" />}>
                <Route path="/whatsapp" element={<WhatsAppConnection />} />
              </Route>
              <Route path="/marketing/crm" element={<MarketingCrm />} />
              <Route path="/marketing/campanhas" element={<MarketingCampaigns />} />
              <Route path="/marketing/landing-pages" element={<MarketingLandingPages />} />
              <Route path="/marketing/analytics" element={<MarketingAnalytics />} />
            </Route>
          </Routes>
        </BrowserRouter>
        <Toaster richColors position="top-right" />
      </AuthProvider>
    </QueryClientProvider>
  );
}
