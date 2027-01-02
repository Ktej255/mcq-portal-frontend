"use client";

import React, { useEffect } from 'react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { KeyRound, LockKeyhole, LogOut, Settings, X } from 'lucide-react';

import {
  adminNavItems,
  studentNavSectionsFor,
  subjectNavItemsFor,
  type StudentNavItem,
} from '@/lib/navigation/studentNav';
import { EXAM_BRAND, examBrandName, examFromPathname } from '@/lib/exams/examRoutes';
import { useAuth } from '@/lib/contexts/AuthContext';
import { Button } from '@/components/ui/button';
import { activateUpscMasterPass } from '@/lib/upsc/masterPass';
import { gsLmsService, type GsSubjectAvailabilityOut } from '@/services/api/gsLmsService';
import { apiClient } from '@/services/api/client';

interface SidebarProps {
  isAdmin?: boolean;
  isOpen?: boolean;
  onClose?: () => void;
}

export function DashboardSidebar({ isAdmin = false, isOpen = false, onClose }: SidebarProps) {
  const pathname = usePathname();
  const router = useRouter();
  const currentSearchParams = useSearchParams();
  const { user, logout } = useAuth();
  // `isAdmin` is supplied by the server-role-aware layouts; never inferred
  // from the email address here.
  const hasMasterAccess = isAdmin;
  const currentTab = currentSearchParams.get('tab');
  const exam = examFromPathname(pathname);
  const { openSlugs: openSubjectSlugs, subjects: apiSubjects } = useOpenSubjectSlugs(!isAdmin && !!user, exam);
  const trialDaysLeft = useSoftTrialDaysLeft(!isAdmin && !!user);
  const subjectNavItems = subjectNavItemsFor(apiSubjects, exam);
  const subjectSlug = (item: StudentNavItem) => item.slug ?? item.href.split('/').pop() ?? '';

  const openMasterPass = () => {
    activateUpscMasterPass(user?.email, { notify: true });
    router.push('/admin/dashboard');
    onClose?.();
  };

  const isItemActive = (item: StudentNavItem) => {
    if (item.match) return item.match(pathname, currentTab);
    return pathname === item.href || pathname.startsWith(`${item.href}/`);
  };

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose?.();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  const renderNavLink = (item: StudentNavItem) => {
    const isActive = isItemActive(item);
    return (
      <Link
        key={item.name}
        href={item.href}
        onClick={onClose}
        aria-current={isActive ? 'page' : undefined}
        className={`group flex min-h-11 items-center gap-3 rounded-lg px-4 py-3 transition-all duration-300 ${
          isActive
            ? 'bg-[#1a3a2a] font-bold text-white shadow-lg shadow-[#1a3a2a]/10'
            : 'text-[#5d675f] hover:bg-[#f2eadc] hover:text-[#13251d]'
        }`}
      >
        <item.icon className={`h-5 w-5 transition-transform group-hover:scale-110 ${isActive ? 'text-white' : ''}`} />
        <span className="text-sm tracking-tight">{item.name}</span>
        {isActive && <div className="ml-auto h-1.5 w-1.5 rounded-full bg-current" />}
      </Link>
    );
  };

  return (
    <>
      {/* Mobile Overlay */}
      {isOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/60 backdrop-blur-sm animate-in fade-in duration-300 md:hidden"
          aria-hidden="true"
          onClick={onClose}
        />
      )}

      <aside
        id="dashboard-sidebar"
        aria-label="Main navigation"
        className={`
        fixed inset-y-0 left-0 z-50 flex h-full w-72 flex-col border-r border-[#dcd5c7] bg-[#fffdf8] transition-all duration-500 md:relative md:translate-x-0
        ${isOpen ? 'translate-x-0 shadow-2xl' : '-translate-x-full'}
      `}>
        <div className="flex h-24 items-center justify-between px-8">
          <div className="flex items-center gap-3">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#1a3a2a]">
              <span className="text-sm font-black text-white">{EXAM_BRAND[exam].charAt(0)}</span>
            </div>
            <h2 className="text-xl font-black uppercase italic tracking-tighter text-[#13251d]">{examBrandName(pathname)}</h2>
          </div>
          <Button
            variant="ghost"
            size="icon"
            className="h-11 w-11 rounded-full p-0 md:hidden"
            onClick={onClose}
            aria-label="Close navigation"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </Button>
        </div>

        <div className="flex-1 space-y-7 overflow-y-auto px-4 py-4">
          {studentNavSectionsFor(exam).map((section) => (
            <div key={section.label} className="space-y-1">
              <p className="mb-3 px-4 text-[10px] font-black uppercase tracking-[0.2em] text-[#7b7469]">
                {section.label}
              </p>
              <nav aria-label={section.label} className="space-y-1">{section.items.map(renderNavLink)}</nav>
            </div>
          ))}

          {hasMasterAccess ? (
            <div className="space-y-1 border-t border-[#e5dfd3] pt-5">
              <p className="mb-3 px-4 text-[10px] font-black uppercase tracking-[0.2em] text-[#1d9e75]">
                Master QA (Only You)
              </p>
              <nav aria-label="Operator navigation" className="space-y-1">{adminNavItems.map(renderNavLink)}</nav>
            </div>
          ) : (
            <div className="space-y-1">
              <p className="mb-3 px-4 text-[10px] font-black uppercase tracking-[0.2em] text-[#7b7469]">
                More subjects
              </p>
              <div className="space-y-1">
                {subjectNavItems.map((item) =>
                  openSubjectSlugs.has(subjectSlug(item)) ? (
                    renderNavLink(item)
                  ) : (
                    <div
                      key={item.name}
                      aria-disabled="true"
                      title="Opens soon"
                      className="flex min-h-11 cursor-not-allowed items-center gap-3 rounded-lg px-4 py-3 text-[#a59f93]"
                    >
                      <LockKeyhole className="h-5 w-5" aria-hidden="true" />
                      <span className="text-sm tracking-tight">{item.name}</span>
                      <span className="ml-auto rounded-full border border-[#dcd5c7] bg-[#f2eadc] px-2 py-0.5 text-[9px] font-black uppercase tracking-[0.12em] text-[#8c5d14]">
                        Soon
                      </span>
                    </div>
                  ),
                )}
              </div>
            </div>
          )}
        </div>

        <div className="mt-auto space-y-6 p-6">
          {hasMasterAccess ? (
            <div className="rounded-lg border border-[#1d9e75]/30 bg-[#e7f5ee] p-4">
              <div className="flex items-start gap-3">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-[#1a3a2a] text-white">
                  <KeyRound className="h-4 w-4" />
                </div>
                <div>
                  <p className="text-sm font-black text-[#13251d]">Master Pass</p>
                  <p className="mt-1 text-xs font-bold leading-5 text-[#476258]">
                    You see the exact student tabs above plus every published paper (EN &amp; HI).
                  </p>
                </div>
              </div>
              <button
                type="button"
                data-testid="master-one-pass"
                onClick={openMasterPass}
                className="mt-3 inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-md bg-[#1a3a2a] px-3 text-xs font-black uppercase tracking-[0.12em] text-white transition hover:bg-[#10291d]"
              >
                Admin Console
              </button>
            </div>
          ) : null}

          {!hasMasterAccess && trialDaysLeft !== null && (
            <div className="rounded-lg border border-[#cde5d7] bg-[#eef6f1] px-3.5 py-2.5 text-xs text-[#1a3a2a]">
              <p className="font-black uppercase tracking-[0.12em] text-[#1d9e75]">
                {trialDaysLeft > 0 ? `Free Trial · ${trialDaysLeft}d left` : 'Trial Window Ended'}
              </p>
              <p className="mt-0.5 text-[11px] font-semibold text-[#476258]">
                Full Prelims + Mains access is open free during our pilot.
              </p>
            </div>
          )}

          <div className="rounded-lg border border-[#dcd5c7] bg-[#f7f4ee] p-4">
            <div className="mb-4 flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center overflow-hidden rounded-full bg-white">
                {user?.photoURL ? (
                  <span
                    aria-label="User avatar"
                    className="h-full w-full bg-cover bg-center"
                    style={{ backgroundImage: `url(${user.photoURL})` }}
                  />
                ) : (
                  <span aria-label="User avatar" className="text-xs font-bold">{user?.displayName?.[0] || 'U'}</span>
                )}
              </div>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-black">{user?.displayName || 'Student'}</p>
                <p className="truncate text-[10px] font-bold uppercase tracking-widest text-muted-foreground">{hasMasterAccess ? 'Master' : 'Student'}</p>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
               <Link
                href="/settings"
                onClick={onClose}
                className="flex min-h-11 items-center justify-center gap-2 rounded-lg px-2 py-2 text-[10px] font-black uppercase tracking-widest text-[#5d675f] transition-colors hover:bg-white"
              >
                <Settings className="h-3.5 w-3.5" /> Settings
              </Link>
              <button
                onClick={() => {
                  logout();
                  onClose?.();
                }}
                className="flex min-h-11 items-center justify-center gap-2 rounded-lg px-2 py-2 text-[10px] font-black uppercase tracking-widest text-red-500 transition-colors hover:bg-red-50"
              >
                <LogOut className="h-3.5 w-3.5" /> Exit
              </button>
            </div>
          </div>
        </div>
      </aside>
    </>
  );
}

/** Slugs of GS subjects whose content is live, plus the subject list of the
 *  student's exam. Until the backend answers (or if it fails) every subject in
 *  the static `lockedSubjectNavItems` stays locked. */
function useOpenSubjectSlugs(enabled: boolean, exam: string): {
  openSlugs: Set<string>;
  subjects: GsSubjectAvailabilityOut[] | null;
} {
  const [state, setState] = React.useState<{
    openSlugs: Set<string>;
    subjects: GsSubjectAvailabilityOut[] | null;
  }>(() => ({ openSlugs: new Set(), subjects: null }));
  React.useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    gsLmsService
      // UPSC: the student's own exam list (unchanged call); NEET/JEE: that exam's list.
      .getSubjects(exam === 'upsc' ? undefined : exam)
      .then((subjects) => {
        if (!cancelled) {
          setState({
            openSlugs: new Set(subjects.filter((s) => s.available).map((s) => s.slug)),
            subjects,
          });
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [enabled, exam]);
  return state;
}


function useSoftTrialDaysLeft(enabled: boolean): number | null {
  const [daysLeft, setDaysLeft] = React.useState<number | null>(null);
  React.useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    apiClient
      .get('/entitlements/me')
      .then((res) => {
        const d = res?.data?.data?.trial_days_left;
        const src = res?.data?.data?.source;
        if (!cancelled && typeof d === 'number' && (src === 'open' || src === 'trial' || src === 'expired')) {
          setDaysLeft(d);
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [enabled]);
  return daysLeft;
}
