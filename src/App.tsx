import React, { useState, useEffect, useCallback } from 'react';
import { AndroidHeader } from './components/AndroidHeader.js';
import { UniversalGameLibrary } from './components/UniversalGameLibrary.js';
import { AddCustomGameModal } from './components/AddCustomGameModal.js';
import { AndroidNativeGuideModal } from './components/AndroidNativeGuideModal.js';
import { PhoneAuthModal } from './components/PhoneAuthModal.js';
import { BottomNav, TabType } from './components/BottomNav.js';
import { LiveRoomsHub } from './components/LiveRoomsHub.js';
import { RoomViewModal } from './components/RoomViewModal.js';
import { SupportedGame, UserProfile, MatchRoom } from './types.js';
import { ShieldCheck, Zap, Bell, CheckCircle2, AlertCircle, Phone, Sparkles, ArrowLeft, ChevronRight, Smartphone, Radio, Ticket } from 'lucide-react';
import { testConnection, authFetch, auth, authManager } from './lib/firebase.js';

export default function App() {
  const [currentUser, setCurrentUser] = useState<UserProfile | null>(null);
  const [activeTab, setActiveTab] = useState<TabType>('hub');

  // Modals
  const [isAuthOpen, setIsAuthOpen] = useState(false);
  const [isAddCustomGameOpen, setIsAddCustomGameOpen] = useState(false);
  const [isAndroidGuideOpen, setIsAndroidGuideOpen] = useState(false);

  // Live Match Rooms & SubTab state

  const [selectedRoom, setSelectedRoom] = useState<MatchRoom | null>(null);

  // Parse room invite URL parameter (?room=rm_...&token=...)
  useEffect(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      const roomCode = params.get('room');
      const token = params.get('token') || params.get('inviteToken');

      if (roomCode) {
        if (token) {
          authFetch(`/api/rooms/${roomCode}/invitations/redeem`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ token }),
          })
            .then((res) => res.json())
            .then((data) => {
              if (data.success && data.room) {
                setSelectedRoom(data.room);
                setActiveTab('sessions');
                setMatchesSubTab('rooms');
                showToast('Successfully redeemed room invitation!', 'success');
              } else {
                fetch(`/api/rooms/${roomCode}`)
                  .then((res) => res.json())
                  .then((d) => {
                    if (d.success && d.room) {
                      setSelectedRoom(d.room);
                      setActiveTab('sessions');
                      setMatchesSubTab('rooms');
                    }
                  })
                  .catch(() => {});
              }
            })
            .catch(() => {
              fetch(`/api/rooms/${roomCode}`)
                .then((res) => res.json())
                .then((d) => {
                  if (d.success && d.room) {
                    setSelectedRoom(d.room);
                    setActiveTab('sessions');
                    setMatchesSubTab('rooms');
                  }
                })
                .catch(() => {});
            });
        } else {
          fetch(`/api/rooms/${roomCode}`)
            .then((res) => res.json())
            .then((data) => {
              if (data.success && data.room) {
                setSelectedRoom(data.room);
                setActiveTab('sessions');
                setMatchesSubTab('rooms');
              }
            })
            .catch(() => {});
        }
      }
    } catch (e) {
      // ignore
    }
  }, []);

  // Loading & notification states
  const [toast, setToast] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  const showToast = (message: string, type: 'success' | 'error' = 'success') => {
    setToast({ type, message });
    setTimeout(() => setToast(null), 4000);
  };

  // Helper to determine if any authenticated session is active
  const isAnyAuthenticated = useCallback(() => {
    return authManager.isAuthenticated() || Boolean(auth.currentUser);
  }, []);

  // Test connection & restore session from secure storage (e.g. Android Keystore) on boot
  useEffect(() => {
    testConnection().catch(() => {});
    authManager.restoreSession().catch(() => {});
  }, []);

  // Fetch the signed-in player profile. Free-to-play accounts do not create wallets.
  const fetchUserData = useCallback(async () => {
    if (!isAnyAuthenticated()) return;
    try {
      const res = await authFetch('/api/auth/user');
      if (res.status === 401 || !res.ok) return;
      const data = await res.json();
      if (data.success) setCurrentUser(data.user);
    } catch (err) {
      console.warn('[App] Notice: Transient network state fetching user data:', err);
    }
  }, [isAnyAuthenticated]);

  // Initialize data and listen to auth changes across both Gaming Hub AuthManager & Firebase
  useEffect(() => {
    const handleAuthChange = () => {
      if (isAnyAuthenticated()) {
        fetchUserData();
      } else {
        // Unauthenticated state
        setCurrentUser(null);
      }
    };

    // 1. Firebase auth state listener
    const unsubscribeFirebase = auth.onAuthStateChanged(() => {
      handleAuthChange();
    });

    // 2. Gaming Hub independent AuthManager state listener
    const unsubscribeGh = authManager.subscribe(() => {
      handleAuthChange();
    });


    return () => {
      unsubscribeFirebase();
      unsubscribeGh();
    };
  }, [isAnyAuthenticated, fetchUserData]);

  const hasActiveSession = false;

  return (
    <div className="min-h-screen bg-[#07090E] text-zinc-100 w-full flex justify-center">
      {/* Responsive Mobile-First Shell Frame with Desktop Scaling */}
      <div className="w-full max-w-none md:max-w-3xl lg:max-w-5xl xl:max-w-6xl min-h-screen flex flex-col bg-[#07090E] relative border-x-0 md:border-x border-white/[0.04] shadow-none md:shadow-2xl pb-24 box-border">
        
        {/* Android Header with Branding, Wallet Balance & Profile */}
        <AndroidHeader
          hasActiveSession={hasActiveSession}
          currentUser={currentUser}
          onOpenProfile={() => setActiveTab('profile')}
        />

        {/* Global Floating Toast */}
        {toast && (
          <div className="fixed top-16 left-1/2 -translate-x-1/2 z-50 w-11/12 max-w-sm animate-in slide-in-from-top duration-200">
            <div
              className={`p-3 rounded-xl border shadow-lg flex items-center gap-2.5 text-xs font-semibold backdrop-blur-md ${
                toast.type === 'success'
                  ? 'bg-[#0E131F]/95 border-emerald-500/50 text-emerald-200'
                  : 'bg-[#0E131F]/95 border-rose-500/50 text-rose-200'
              }`}
            >
              {toast.type === 'success' ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
              ) : (
                <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
              )}
              <span className="flex-1">{toast.message}</span>
            </div>
          </div>
        )}

        {/* Main Body View based on Active Tab */}
        <main className="flex-1 p-4 overflow-y-auto space-y-4">
          
          {/* TAB 1: HUB LOBBY */}
          {activeTab === 'hub' && (
            <div className="space-y-5 animate-in fade-in duration-200">
              {/* Sleek, Unobtrusive Player Status Bar */}
              <div className="flex items-center justify-between px-0 text-xs">
                <div className="flex items-center gap-2">
                  <span className="text-zinc-500 font-medium">Player:</span>
                  <span className="font-extrabold text-white">
                    {currentUser?.displayName || 'Guest Player'}
                  </span>
                  {!currentUser && (
                    <button
                      type="button"
                      onClick={() => setIsAuthOpen(true)}
                      className="text-[11px] font-bold text-emerald-400 hover:text-emerald-300 ml-1 underline cursor-pointer"
                    >
                      Sign In
                    </button>
                  )}
                </div>

                <div className="text-emerald-400 font-bold">Free-to-play · No entry fees</div>
              </div>

              {/* Universal free-to-play game library */}
              <UniversalGameLibrary
                userId={currentUser?.id || ''}
                onOpenAddCustomGame={() => setIsAddCustomGameOpen(true)}
                onOpenAndroidGuide={() => setIsAndroidGuideOpen(true)}
                onGameLaunched={(game) => showToast(`Dispatched intent for ${game}!`, 'success')}
              />

              {/* Understated Policy Note */}
              <div className="p-4 rounded-2xl bg-[#0E121E]/60 border border-white/[0.04] text-xs flex items-start gap-2.5 text-zinc-400">
                <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                <p className="text-[11px] leading-relaxed">
                  Gaming Hub V1 is free-to-play. No wallet, deposit, match pass or entry fee is required.
                </p>
              </div>
            </div>
          )}

          {/* Free-to-play information */}
          {false && (
            <div className="p-5 rounded-2xl bg-[#0E121E] border border-white/[0.06]">
              Gaming Hub is free-to-play. No wallet or deposit is required.
            </div>
          )}

          {/* TAB 2: LIVE ROOMS */}
          {activeTab === 'sessions' && (
            <div className="space-y-4 animate-in fade-in duration-200">
              <LiveRoomsHub
                currentUser={currentUser}
                onSelectRoom={(room) => setSelectedRoom(room)}
                onOpenAuth={() => setIsAuthOpen(true)}
              />
            </div>
          )}

          {/* TAB 4: PROFILE */}
          {activeTab === 'profile' && (
            <div className="space-y-5 animate-in fade-in duration-200">
              {/* Gamer Profile Card */}
              <div className="p-6 rounded-3xl bg-[#0E121E] border border-white/[0.08] text-center shadow-xl relative overflow-hidden">
                <div className="w-20 h-20 rounded-2xl mx-auto mb-3 bg-gradient-to-br from-zinc-800 to-zinc-950 border-2 border-emerald-500/50 flex items-center justify-center font-black text-emerald-400 text-2xl shadow-lg shadow-emerald-500/10">
                  {currentUser?.displayName?.slice(0, 2).toUpperCase() || 'GH'}
                </div>
                <h3 className="font-black text-lg text-white">
                  {currentUser?.displayName || 'Guest Player'}
                </h3>
                <p className="text-xs text-zinc-400 font-mono mt-0.5">
                  {currentUser?.phoneNumber || (currentUser ? `Gamer ID #${currentUser.id.slice(-8).toUpperCase()}` : 'Unregistered Guest Session')}
                </p>
                <div className="mt-3 flex items-center justify-center gap-2">
                  <span className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[10px] font-bold border ${
                    currentUser
                      ? 'bg-emerald-950/80 text-emerald-300 border-emerald-500/40'
                      : 'bg-zinc-900 text-zinc-400 border-white/10'
                  }`}>
                    <span className={`w-1.5 h-1.5 rounded-full ${currentUser ? 'bg-emerald-400' : 'bg-zinc-500'}`} />
                    {currentUser ? `Status: ${currentUser.role.toUpperCase()}` : 'Guest Session'}
                  </span>
                </div>
              </div>

              {/* Free-to-play account status */}
              <div className="p-4 rounded-2xl bg-[#0E121E] border border-white/[0.06]">
                <div className="text-[10px] font-black uppercase tracking-wider text-emerald-400">Free-to-play account</div>
                <div className="text-sm font-bold text-white mt-1">No wallet or entry fees</div>
                <div className="text-[11px] text-zinc-400 mt-1">Browse supported games, join rooms and play without purchasing passes.</div>
              </div>

              {/* Authentication & Security Management */}
              <div className="p-4 rounded-2xl bg-[#0E121E] border border-white/[0.06] flex items-center justify-between gap-3">
                <div>
                  <div className="text-xs font-black text-white">
                    {currentUser ? 'Switch or Verify Account' : 'Sign In to Gaming Hub'}
                  </div>
                  <div className="text-[11px] text-zinc-400 mt-0.5">
                    {currentUser
                      ? 'Protected by Firebase Phone Authentication'
                      : 'Access your profile, rooms and free games'}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setIsAuthOpen(true)}
                  className="min-h-[40px] px-4 py-2 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-white/10 text-white font-black text-xs transition-colors shrink-0 cursor-pointer"
                >
                  {currentUser ? 'Account' : 'Sign In'}
                </button>
              </div>

              {/* Platform & Account Settings */}
              <div className="space-y-2 pt-2 border-t border-zinc-800/80">
                <div className="text-[11px] font-bold uppercase tracking-wider text-zinc-400 px-1">
                  Gaming Hub Platform
                </div>

                {/* Android Discovery Architecture Guide */}
                <button
                  type="button"
                  onClick={() => setIsAndroidGuideOpen(true)}
                  className="w-full p-3.5 rounded-xl bg-[#0E131F] border border-zinc-800 hover:border-zinc-700 text-left transition-all flex items-center justify-between group active:scale-[0.99]"
                >
                  <div className="flex items-center gap-3">
                    <div className="w-9 h-9 rounded-lg bg-zinc-900 border border-zinc-800 flex items-center justify-center text-zinc-300">
                      <Smartphone className="w-4 h-4" />
                    </div>
                    <div>
                      <div className="text-xs font-bold text-zinc-100">Android Discovery Architecture</div>
                      <p className="text-[11px] text-zinc-400">
                        Package visibility &lt;queries&gt;, Intent URIs & runtime bridge
                      </p>
                    </div>
                  </div>
                  <ChevronRight className="w-4 h-4 text-zinc-400 group-hover:text-zinc-200 transition-colors" />
                </button>

                {/* Player Authentication & Account Security */}
                <button
                  type="button"
                  onClick={() => setIsAuthOpen(true)}
                  className="w-full p-3.5 rounded-xl bg-[#0E131F] border border-zinc-800 hover:border-zinc-700 text-left transition-all flex items-center justify-between group active:scale-[0.99] cursor-pointer"
                >
                  <div className="flex items-center gap-3">
                    <div className="w-9 h-9 rounded-lg bg-zinc-900 border border-zinc-800 flex items-center justify-center text-emerald-400">
                      <ShieldCheck className="w-4 h-4" />
                    </div>
                    <div>
                      <div className="text-xs font-bold text-zinc-100">Player Authentication & Security</div>
                      <p className="text-[11px] text-zinc-400">
                        Manage Google sign-in and verified player credentials
                      </p>
                    </div>
                  </div>
                  <ChevronRight className="w-4 h-4 text-zinc-400 group-hover:text-zinc-200 transition-colors" />
                </button>
              </div>
            </div>
          )}

        </main>

        {/* Bottom Navigation */}
        <BottomNav
          activeTab={activeTab}
          onChangeTab={setActiveTab}
          hasActiveSession={hasActiveSession}
        />

        {/* Phone Authentication Modal */}
        <PhoneAuthModal
          isOpen={isAuthOpen}
          onClose={() => setIsAuthOpen(false)}
          currentUser={currentUser}
          onLoginSuccess={(user) => {
            setCurrentUser(user);
            fetchUserData();
            showToast(`Welcome ${user.displayName}!`, 'success');
          }}
        />

        {/* Add Custom Game Modal */}
        <AddCustomGameModal
          isOpen={isAddCustomGameOpen}
          onClose={() => setIsAddCustomGameOpen(false)}
          userId={currentUser?.id || ''}
          onGameAdded={(newGame) => {
            showToast(`${newGame.name} added to universal library!`, 'success');
          }}
        />

        {/* Android Native Discovery Technical Guide Modal */}
        <AndroidNativeGuideModal
          isOpen={isAndroidGuideOpen}
          onClose={() => setIsAndroidGuideOpen(false)}
        />

        {/* Live Match Room & Chat Modal */}
        {selectedRoom && (
          <RoomViewModal
            room={selectedRoom}
            currentUser={currentUser}
            onClose={() => setSelectedRoom(null)}
            onRoomUpdated={(updated) => setSelectedRoom(updated)}
          />
        )}

      </div>
    </div>
  );
}
