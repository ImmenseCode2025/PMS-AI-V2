import React from "react";

export default function TablePagination({ page, pageSize = 10, total, onPageChange }) {
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  if (total <= pageSize) return null;

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-800 px-4 py-3 text-xs text-slate-400">
      <span>Showing {page * pageSize + 1}–{Math.min((page + 1) * pageSize, total)} of {total} records</span>
      <div className="flex w-full items-center justify-between gap-2 md:w-auto md:justify-start">
        <button type="button" onClick={() => onPageChange(page - 1)} disabled={page === 0} className="min-h-10 rounded-lg border border-slate-700 px-4 py-1.5 font-semibold md:min-h-0 md:px-3 text-slate-300 hover:border-slate-500 disabled:opacity-40">Previous</button>
        <span className="whitespace-nowrap">Page {page + 1} of {pageCount}</span>
        <button type="button" onClick={() => onPageChange(page + 1)} disabled={page + 1 >= pageCount} className="min-h-10 rounded-lg border border-slate-700 px-4 py-1.5 font-semibold md:min-h-0 md:px-3 text-slate-300 hover:border-slate-500 disabled:opacity-40">Next</button>
      </div>
    </div>
  );
}
