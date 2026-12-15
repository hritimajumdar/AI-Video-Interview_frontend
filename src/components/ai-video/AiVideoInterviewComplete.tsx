import React from "react";
import { CheckCircle2, ShieldCheck, FileText, Video, Sparkles, ArrowRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { AiVideoCompleteResponse } from "@/lib/aiVideoInterviewApi";

interface AiVideoInterviewCompleteProps {
  candidateName: string;
  jobTitle: string;
  result?: AiVideoCompleteResponse | null;
}

export const AiVideoInterviewComplete: React.FC<AiVideoInterviewCompleteProps> = ({
  candidateName,
  jobTitle,
  result,
}) => {
  return (
    <div className="min-h-screen bg-gradient-to-br from-[#0B0F19] via-[#111827] to-[#0F172A] text-slate-100 flex items-center justify-center p-4 md:p-8 font-sans">
      <div className="w-full max-w-xl p-8 rounded-3xl bg-slate-900/80 border border-slate-800 shadow-2xl backdrop-blur-xl text-center relative overflow-hidden">
        {/* Glow */}
        <div className="absolute -top-32 left-1/2 -translate-x-1/2 w-80 h-80 bg-emerald-500/15 rounded-full blur-3xl pointer-events-none" />

        {/* Emerald Check Icon */}
        <div className="relative mx-auto mb-6 flex h-20 w-20 items-center justify-center rounded-2xl bg-gradient-to-tr from-emerald-500 to-teal-400 shadow-xl shadow-emerald-500/25">
          <CheckCircle2 className="h-10 w-10 text-white" />
        </div>

        <h1 className="text-3xl font-bold tracking-tight text-white mb-2">
          Interview Completed!
        </h1>
        <p className="text-slate-400 text-sm mb-8">
          Thank you, <strong className="text-slate-200">{candidateName}</strong>. Your AI Video Interview for the <strong className="text-slate-200">{jobTitle}</strong> position has been successfully recorded.
        </p>

        {/* Artifacts status cards */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-left mb-8">
          <div className="p-4 rounded-2xl bg-slate-950/70 border border-slate-800/80 flex items-start gap-3.5">
            <div className="p-2.5 rounded-xl bg-cyan-500/10 text-cyan-400 shrink-0">
              <Video className="h-5 w-5" />
            </div>
            <div>
              <div className="text-xs font-semibold text-white">Video Recording</div>
              <div className="text-[11px] text-slate-400 mt-0.5">
                Securely saved for hiring review
              </div>
            </div>
          </div>

          <div className="p-4 rounded-2xl bg-slate-950/70 border border-slate-800/80 flex items-start gap-3.5">
            <div className="p-2.5 rounded-xl bg-indigo-500/10 text-indigo-400 shrink-0">
              <FileText className="h-5 w-5" />
            </div>
            <div>
              <div className="text-xs font-semibold text-white">Interview Transcript</div>
              <div className="text-[11px] text-slate-400 mt-0.5">
                Formatted & indexed for hiring review
              </div>
            </div>
          </div>
        </div>

        {/* Next Steps Notification */}
        <div className="p-5 rounded-2xl bg-gradient-to-r from-cyan-950/30 via-indigo-950/30 to-purple-950/30 border border-indigo-500/30 text-left mb-8">
          <div className="flex items-center gap-2 text-cyan-400 text-xs font-semibold uppercase tracking-wider mb-1.5">
            <Sparkles className="h-3.5 w-3.5" />
            <span>Next Steps</span>
          </div>
          <p className="text-xs text-slate-300 leading-relaxed">
            Our technical panel is reviewing your responses. If you pass this vetting stage, you will automatically receive an invitation on <strong>WhatsApp and Email</strong> to schedule your <strong>L1 Technical Panel Interview</strong>.
          </p>
        </div>

        <div className="flex flex-col items-center gap-3">
          <p className="text-xs text-slate-500">
            You may now safely close this browser window.
          </p>
        </div>
      </div>
    </div>
  );
};
