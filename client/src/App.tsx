import { useState, useEffect, useRef } from "react";
import { Capacitor } from "@capacitor/core";
import { SplashScreen } from "@capacitor/splash-screen";
import { StatusBar, Style } from "@capacitor/status-bar";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { Route, Switch, useLocation, Link } from "wouter";
import ErrorBoundary from "./components/ErrorBoundary";
import { ThemeProvider, useTheme } from "./contexts/ThemeContext";
import { trpc } from "@/lib/trpc";
import { clearStoredSimpleAuthToken } from "@/lib/authSession";
import Login from "./pages/Login";
import Dashboard from "./pages/Dashboard";
import Events from "./pages/Events";
import CalendarPage from "./pages/CalendarPage";
import WeeklyCalendarPage from "./pages/WeeklyCalendarPage";
import Finance from "./pages/Finance";
import Medications from "./pages/Medications";
import DiaryPage from "./pages/DiaryPage";
import { PrivacyPolicyPage, SupportPage } from "./pages/PublicLegalPages";

import {
  LayoutDashboard,
  Calendar,
  CalendarDays,
  CalendarRange,
  DollarSign,
  Moon,
  Sun,
  LogOut,
  Menu,
  X,
  Book,
  WifiOff
} from "lucide-react";
import { Button } from "@/components/ui/button";

interface NavigationProps {
  userRole?: string;
  username?: string;
}

// Verifica se o usuário tem acesso restrito (role "trainer" vinda do banco)
function isRestrictedUser(userRole?: string): boolean {
  return userRole === "trainer";
}

function Navigation({ userRole, username }: NavigationProps) {
  const [location] = useLocation();
  const { theme, toggleTheme } = useTheme();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const logoutMutation = trpc.auth.logout.useMutation({
    onSuccess: () => {
      clearStoredSimpleAuthToken();
      window.location.reload();
    },
    onError: () => {
      clearStoredSimpleAuthToken();
      window.location.reload();
    },
  });

  // Itens de menu por role, alinhados com as rotas da <Switch> e com o backend (nonTrainerProcedure).
  // /medicamentos segue com rota ativa, porém oculto do menu.
  const allNavItems = [
    { path: "/", label: "Mensal", icon: CalendarDays, roles: ["admin", "trainer", "user"] },
    { path: "/agenda", label: "Semanal", icon: CalendarRange, roles: ["admin", "trainer", "user"] },
    { path: "/eventos", label: "Escala", icon: Calendar, roles: ["admin"] },
    { path: "/dashboard", label: "Dashboard", icon: LayoutDashboard, roles: ["admin"] },
    { path: "/diario", label: "Diário", icon: Book, roles: ["admin", "user"] },
    { path: "/financeiro", label: "Financeiro", icon: DollarSign, roles: ["admin", "user"] },
  ];

  const navItems = allNavItems.filter(item => item.roles.includes(userRole || ""));

  return (
    <>
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex flex-col w-64 bg-card border-r h-screen fixed left-0 top-0">
        <div className="p-6 border-b">
          <h1 className="text-xl font-bold bg-gradient-to-r from-indigo-500 to-purple-600 bg-clip-text text-transparent">
            Meus Plantões
          </h1>
          <p className="text-xs text-muted-foreground mt-1">
            {username ? `Olá, ${username}` : "2026"}
          </p>
        </div>

        <nav className="flex-1 p-4 space-y-1">
          {navItems.map((item) => {
            const Icon = item.icon;
            const isActive = location === item.path;
            return (
              <Link
                key={item.path}
                href={item.path}
                className={`flex items-center gap-3 px-4 py-3 rounded-lg transition-all ${
                  isActive
                    ? "bg-primary text-primary-foreground"
                    : "hover:bg-accent"
                }`}
              >
                <Icon className="w-5 h-5" />
                <span className="font-medium">{item.label}</span>
              </Link>
            );
          })}
        </nav>

        <div className="p-4 border-t space-y-2">
          <Button
            variant="ghost"
            className="w-full justify-start gap-3"
            onClick={toggleTheme}
          >
            {theme === "dark" ? <Sun className="w-5 h-5" /> : <Moon className="w-5 h-5" />}
            <span>{theme === "dark" ? "Modo Claro" : "Modo Escuro"}</span>
          </Button>
          <Button
            variant="ghost"
            className="w-full justify-start gap-3 text-red-500 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-900/20"
            onClick={() => logoutMutation.mutate()}
          >
            <LogOut className="w-5 h-5" />
            <span>Sair</span>
          </Button>
        </div>
      </aside>

      {/* Mobile Header */}
      <header className="lg:hidden fixed top-0 left-0 right-0 h-[calc(4rem+env(safe-area-inset-top,0px))] pt-[env(safe-area-inset-top,0px)] bg-card border-b z-50 flex items-center justify-between px-4">
        <div>
          <h1 className="text-lg font-bold bg-gradient-to-r from-indigo-500 to-purple-600 bg-clip-text text-transparent">
            Meus Plantões
          </h1>
          {username && (
            <p className="text-[10px] text-muted-foreground">Olá, {username}</p>
          )}
        </div>
        <div className="flex items-center gap-2">
          <Button variant="ghost" size="icon" onClick={toggleTheme}>
            {theme === "dark" ? <Sun className="w-5 h-5" /> : <Moon className="w-5 h-5" />}
          </Button>
          <Button variant="ghost" size="icon" onClick={() => setMobileMenuOpen(!mobileMenuOpen)}>
            {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
          </Button>
        </div>
      </header>

      {/* Mobile Menu */}
      {mobileMenuOpen && (
        <div className="lg:hidden fixed inset-x-0 bottom-0 top-[calc(4rem+env(safe-area-inset-top,0px))] bg-background z-40">
          <nav className="p-4 space-y-1">
            {navItems.map((item) => {
              const Icon = item.icon;
              const isActive = location === item.path;
              return (
                <Link
                  key={item.path}
                  href={item.path}
                  className={`flex items-center gap-3 px-4 py-3 rounded-lg transition-all ${
                    isActive
                      ? "bg-primary text-primary-foreground"
                      : "hover:bg-accent"
                  }`}
                  onClick={() => setMobileMenuOpen(false)}
                >
                  <Icon className="w-5 h-5" />
                  <span className="font-medium">{item.label}</span>
                </Link>
              );
            })}
            <Button
              variant="ghost"
              className="w-full justify-start gap-3 text-red-500 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-900/20 mt-4"
              onClick={() => logoutMutation.mutate()}
            >
              <LogOut className="w-5 h-5" />
              <span>Sair</span>
            </Button>
          </nav>
        </div>
      )}

      {/* Mobile Bottom Navigation */}
      <nav className="lg:hidden fixed bottom-0 left-0 right-0 bg-card border-t z-50 flex items-start justify-around px-2 pt-2" style={{ paddingBottom: 'max(env(safe-area-inset-bottom, 0px), 8px)', height: 'calc(4rem + max(env(safe-area-inset-bottom, 0px), 8px))' }}>
        {navItems.slice(0, 5).map((item) => {
          const Icon = item.icon;
          const isActive = location === item.path;
          return (
            <Link
              key={item.path}
              href={item.path}
              className={`flex flex-col items-center gap-1 px-3 py-2 rounded-lg transition-all ${
                isActive ? "text-primary" : "text-muted-foreground"
              }`}
            >
              <Icon className="w-5 h-5" />
              <span className="text-[10px] font-medium">{item.label}</span>
            </Link>
          );
        })}
      </nav>
    </>
  );
}

interface AuthenticatedAppProps {
  userRole?: string;
  username?: string;
}

function AuthenticatedApp({ userRole, username }: AuthenticatedAppProps) {
  const [location, setLocation] = useLocation();

  // Redirecionar trainers para /agenda em rotas sensíveis
  useEffect(() => {
    if (isRestrictedUser(userRole)) {
      // Bloquear acesso a rotas sensíveis
      const restrictedPaths = ["/eventos", "/dashboard", "/financeiro", "/workplaces", "/medicamentos", "/diario"];
      if (restrictedPaths.includes(location)) {
        setLocation("/agenda");
      }
    }
  }, [userRole, location, setLocation]);

  return (
    <div className="min-h-screen bg-background">
      <Navigation userRole={userRole} username={username} />
      <main className="lg:ml-64 pt-[calc(4rem+env(safe-area-inset-top,0px))] pb-[calc(5rem+max(env(safe-area-inset-bottom,0px),8px))] lg:pt-0 lg:pb-0">
        <div className="w-full px-4 py-4 lg:px-8 max-w-[1920px] mx-auto">
          <Switch>
            {/* Rota do calendário mensal - acessível a todos */}
            <Route path="/" component={CalendarPage} />
            {/* Rotas exclusivas para admin */}
            {userRole === "admin" && (
              <>
                <Route path="/eventos" component={Events} />
                <Route path="/dashboard" component={Dashboard} />
              </>
            )}
            {/* Rotas para todos os usuários logados (exceto trainers e usuários restritos) */}
            {(userRole === "admin" || userRole === "user") && (
              <>
                <Route path="/financeiro" component={Finance} />
                <Route path="/medicamentos" component={Medications} />
                <Route path="/diario" component={DiaryPage} />
              </>
            )}
            {/* Rota do calendário semanal - acessível a todos */}
            <Route path="/agenda" component={WeeklyCalendarPage} />
            {/* Fallback */}
            <Route>
              <div className="text-center py-20">
                <h1 className="text-2xl font-bold">Página não encontrada</h1>
                <Link
                  href={isRestrictedUser(userRole) ? "/agenda" : "/"}
                  className="text-primary hover:underline mt-4 inline-block"
                >
                  Voltar ao início
                </Link>
              </div>
            </Route>
          </Switch>
        </div>
      </main>
    </div>
  );
}

interface AuthenticatedUserInfo {
  username?: string;
  role?: string;
  userId?: number;
}

// Janela curta pós-login em que uma checagem com cookie ainda ausente não derruba a sessão
const POST_LOGIN_GRACE_MS = 5000;

function AppContent() {
  const [location] = useLocation();
  const [isAuthenticated, setIsAuthenticated] = useState<boolean | null>(null);
  const [userInfo, setUserInfo] = useState<AuthenticatedUserInfo | null>(null);
  const lastLoginAtRef = useRef(0);
  const { data: authData, isLoading, isError, refetch, dataUpdatedAt } = trpc.auth.checkSimpleAuth.useQuery();

  useEffect(() => {
    if (isLoading || !authData) return;

    if (authData.isAuthenticated) {
      setIsAuthenticated(true);
      setUserInfo(authData.user ?? null);
      return;
    }

    // Evita que uma checagem pós-login com cookie ausente derrube a entrada recém-confirmada.
    // Fora dessa janela, expiração/revogação encerra a sessão normalmente.
    if (Date.now() - lastLoginAtRef.current < POST_LOGIN_GRACE_MS) return;

    setIsAuthenticated(false);
    setUserInfo(null);
    // dataUpdatedAt garante reavaliação a cada refetch, mesmo com resposta idêntica
  }, [authData, isLoading, dataUpdatedAt]);

  if (location === "/privacy") {
    return <PrivacyPolicyPage />;
  }

  if (location === "/support") {
    return <SupportPage />;
  }

  const handleLoginSuccess = (loginUserInfo: AuthenticatedUserInfo) => {
    // No iOS/TestFlight, a checagem imediatamente após o login pode ficar pendente.
    // Como o login já foi validado pelo backend, entramos no app com os dados retornados
    // pela própria mutação e apenas atualizamos a sessão em segundo plano.
    lastLoginAtRef.current = Date.now();
    setIsAuthenticated(true);
    setUserInfo(loginUserInfo);

    refetch()
      .then(result => {
        if (result.data?.isAuthenticated) {
          setUserInfo(result.data.user ?? null);
        }
      })
      .catch(error => {
        console.warn("[Auth] Background session refresh failed after login:", error);
      });
  };

  if (isAuthenticated === null && isLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background">
        <div className="w-8 h-8 border-4 border-primary border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  // Falha de rede/servidor na checagem de sessão: não confundir com sessão expirada
  if (isError && isAuthenticated !== true) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center gap-4 bg-background px-6 text-center">
        <WifiOff className="w-10 h-10 text-muted-foreground" />
        <div>
          <h1 className="text-lg font-semibold">Falha de conexão</h1>
          <p className="text-sm text-muted-foreground mt-1">
            Não foi possível verificar sua sessão. Verifique sua internet e tente novamente.
          </p>
        </div>
        <Button onClick={() => { void refetch(); }}>Tentar novamente</Button>
      </div>
    );
  }

  if (!isAuthenticated) {
    return <Login onLoginSuccess={handleLoginSuccess} />;
  }

  return <AuthenticatedApp userRole={userInfo?.role} username={userInfo?.username} />;
}

function App() {
  useEffect(() => {
    if (Capacitor.isNativePlatform()) {
      SplashScreen.hide().catch(console.error);
      StatusBar.setStyle({ style: Style.Default }).catch(console.error);
    }
  }, []);

  return (
    <ErrorBoundary>
      <ThemeProvider defaultTheme="light" switchable>
        <TooltipProvider>
          <Toaster />
          <AppContent />
        </TooltipProvider>
      </ThemeProvider>
    </ErrorBoundary>
  );
}

export default App;
