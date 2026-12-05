import { Suspense } from "react"
import { Outlet } from "react-router-dom"
import {
  SidebarInset,
  SidebarProvider,
  SidebarTrigger,
} from "@/components/ui/sidebar"
import { Separator } from "@/components/ui/separator"
import { AppSidebar } from "@/components/layout/AppSidebar"
import { ThemeToggle } from "@/components/shared/ThemeToggle"
import { NotificationBell } from "@/components/layout/NotificationBell"
import { GlobalSearch } from "@/components/layout/GlobalSearch"
import { WhatsNewDialog } from "@/components/layout/WhatsNewDialog"
import { ReviewPromptDialog } from "@/components/review/ReviewPromptDialog"
import { SiteBannerBar } from "@/components/layout/SiteBannerBar"
import { PlanLimitBanner } from "@/components/subscription/PlanLimitBanner"
import { SubscriptionRequiredModal } from "@/components/subscription/SubscriptionRequiredModal"
import { PlanExpiryIndicator } from "@/components/subscription/PlanExpiryIndicator"
import { AiTokenIndicator } from "@/components/layout/AiTokenIndicator"
import { MyWorkBar } from "@/components/layout/MyWorkBar"
import { PreviewBanner } from "@/components/layout/PreviewBanner"
import { PresenceProvider } from "@/contexts/PresenceContext"
import { useAuth } from "@/contexts/AuthContext"
import { PageLoader } from "@/components/shared/PageLoader"
import { InstallAppButton } from "@/components/pwa/InstallAppButton"
// The old in-app support chat stays commented out, not deleted. ServiceDesk4u's own
// support goes through WhatsApp instead: ContactSupportWidget hands the message
// off to ServiceDesk4u's support number. (A project's own number is separate — it
// only powers the embeddable widget on that project's external site, see
// WhatsAppWidgetPage.)
// import { SupportChatWidget } from "@/components/support-chat/SupportChatWidget"
import { ContactSupportWidget } from "@/components/contact-support/ContactSupportWidget"

export function DashboardLayout() {
  // Everything global search can return hangs off a project, so an account with
  // no project surface at all (an external company's IT supporters) gets no
  // search box — the API would refuse it anyway.
  const { can } = useAuth()

  return (
    <PresenceProvider>
      <SidebarProvider>
        <AppSidebar />
        {/* min-w-0: the inset is w-full + flex-1, so its automatic minimum width is the
            whole viewport as soon as any child (e.g. the banner marquee) is wider than that,
            and with the sidebar beside it the page overflows by the sidebar's width. */}
        <SidebarInset className="min-w-0 overflow-x-clip">
          <PreviewBanner />
          <SiteBannerBar />
          <PlanLimitBanner />
          <SubscriptionRequiredModal />
          {/* The header and the "your work" strip under it stick together, so the
              person's own counts stay in view however far a page scrolls. */}
          <div className="sticky top-0 z-10 bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/60">
            <header className="flex h-14 shrink-0 items-center gap-2 border-b px-4">
              <SidebarTrigger className="-ml-1" />
              <Separator orientation="vertical" className="mr-2 h-4" />
              <span className="hidden text-sm font-medium sm:inline">ServiceDesk4u</span>
              <div className="ml-auto flex min-w-0 flex-1 items-center justify-end gap-1 sm:flex-initial">
                <AiTokenIndicator />
                <PlanExpiryIndicator />
                <InstallAppButton className="mr-1" />
                {can("project.read") && <GlobalSearch />}
                <NotificationBell />
                <ThemeToggle />
              </div>
            </header>
            <MyWorkBar />
          </div>
          {/* pb-24 keeps the end of a page (e.g. a right-aligned pager) scrollable
              clear of the floating WhatsApp button, which sits fixed bottom-right. */}
          {/* A div, not <main>: SidebarInset already renders the page's <main> landmark. */}
          <div className="min-w-0 flex-1 p-4 pb-24 md:p-6 md:pb-24">
            {/* Pages load as separate chunks (App.tsx); the sidebar and header
                stay on screen while one is fetched. */}
            <Suspense fallback={<PageLoader />}>
              <Outlet />
            </Suspense>
          </div>
          <WhatsNewDialog />
          <ReviewPromptDialog />
          {/* <SupportChatWidget /> */}
          <ContactSupportWidget />
        </SidebarInset>
      </SidebarProvider>
    </PresenceProvider>
  )
}
