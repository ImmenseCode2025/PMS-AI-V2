import React, { useState, useEffect } from "react";
import {
  Building2,
  MapPin,
  User,
  RefreshCw
} from "lucide-react";
import { getSites, syncSitesFromPMS } from "../api";

export default function SitesView({ onSelectSite }) {
  const [sites, setSites] = useState([]);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);

  const loadSites = async () => {
    try {
      const data = await getSites();
      setSites(data);
    } catch (e) {
      console.error(e);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadSites();
  }, []);

  const handleSyncPMS = async () => {
    setSyncing(true);
    try {
      const data = await syncSitesFromPMS();
      setSites(data);
    } catch (e) {
      console.error("PMS sync error:", e);
    } finally {
      setSyncing(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Title & PMS Sync */}
      <div className="glass-panel p-4 sm:p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="p-2.5 rounded-xl bg-cyan-500/10 text-cyan-400 border border-cyan-500/20">
            <Building2 className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-base font-bold text-white">Multi-Site Parking Facility Management</h2>
            <p className="text-xs text-slate-400">
              Centralized administration of parking sites, assigned managers, camera distributions, and operational status.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 max-sm:w-full">
          <button 
            onClick={handleSyncPMS}
            disabled={syncing}
            className="btn-secondary text-xs flex items-center gap-1.5 max-sm:w-full max-sm:justify-center max-sm:min-h-10"
            title="Sync sites directly from MySQL pms.parking_site"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${syncing ? "animate-spin text-cyan-400" : ""}`} />
            <span>{syncing ? "Syncing PMS..." : "Sync from PMS (MySQL)"}</span>
          </button>
        </div>
      </div>

      {/* Sites Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4 sm:gap-6">
        {sites.map(site => {
          const occPct = Math.round((site.current_occupancy / Math.max(1, site.total_capacity)) * 100);
          return (
            <div key={site.id} className="glass-panel p-4 sm:p-5 space-y-4 flex flex-col justify-between">
              <div>
                <div className="flex items-center justify-between">
                  <span className="font-mono text-cyan-400 font-bold text-xs bg-cyan-950/80 px-2 py-0.5 rounded border border-cyan-800">
                    {site.code}
                  </span>
                  <span className={`badge ${site.status === "Active" ? "badge-emerald" : "badge-slate"}`}>
                    {site.status}
                  </span>
                </div>

                <h3 className="text-base font-bold text-white mt-2 leading-snug">{site.name}</h3>
                <p className="text-xs text-slate-400 flex items-center gap-1.5 mt-1">
                  <MapPin className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                  <span>{site.address}, {site.city}</span>
                </p>

                {site.site_manager_name && (
                  <p className="text-xs text-slate-400 flex items-center gap-1.5 mt-1">
                    <User className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                    <span>Manager: {site.site_manager_name}</span>
                  </p>
                )}
              </div>

              {/* Stats & Occupancy Bar */}
              <div className="space-y-3 pt-3 border-t border-slate-800">
                <div className="grid grid-cols-3 gap-2 text-center">
                  <div className="bg-slate-900/80 p-2 rounded-lg border border-slate-800">
                    <p className="text-[10px] text-slate-400 uppercase font-bold">Cameras</p>
                    <p className="text-sm font-bold text-white font-mono mt-0.5">
                      {site.online_cameras} / {site.total_cameras}
                    </p>
                  </div>
                  <div className="bg-slate-900/80 p-2 rounded-lg border border-slate-800">
                    <p className="text-[10px] text-slate-400 uppercase font-bold">Today Veh</p>
                    <p className="text-sm font-bold text-cyan-400 font-mono mt-0.5">{site.today_vehicle_count}</p>
                  </div>
                  <div className="bg-slate-900/80 p-2 rounded-lg border border-slate-800">
                    <p className="text-[10px] text-slate-400 uppercase font-bold">Capacity</p>
                    <p className="text-sm font-bold text-purple-300 font-mono mt-0.5">{site.total_capacity}</p>
                  </div>
                </div>

                {/* Occupancy */}
                <div>
                  <div className="flex justify-between text-xs mb-1">
                    <span className="text-slate-400">Current Occupancy:</span>
                    <span className="font-bold text-slate-200 font-mono">{site.current_occupancy} ({occPct}%)</span>
                  </div>
                  <div className="w-full bg-slate-800 rounded-full h-1.5 overflow-hidden">
                    <div 
                      className="bg-gradient-to-r from-cyan-500 to-indigo-500 h-1.5 rounded-full" 
                      style={{ width: `${Math.min(100, occPct)}%` }}
                    ></div>
                  </div>
                </div>

                <button
                  onClick={() => onSelectSite(site.id)}
                  className="w-full btn-secondary text-xs justify-center py-2 mt-2 max-sm:min-h-10"
                >
                  Switch Monitoring to this Site
                </button>
              </div>
            </div>
          );
        })}
      </div>

    </div>
  );
}
