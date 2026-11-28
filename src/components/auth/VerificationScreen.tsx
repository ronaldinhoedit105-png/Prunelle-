import React from 'react';
import { RefreshCw, ShieldCheck } from 'lucide-react';
import type { CountryDialInfo } from '../../lib/countries';

export interface VerificationScreenProps {
  phoneE164: string;
  country: CountryDialInfo;
  otpCode: string;
  onOtpCodeChange: (code: string) => void;
  onVerifyOtp: (e: React.FormEvent) => void;
  onResendOtp: () => void;
  onChangePhone: () => void;
  resendCooldownSec: number;
  loading: boolean;
}

export function VerificationScreen({
  phoneE164,
  country,
  otpCode,
  onOtpCodeChange,
  onVerifyOtp,
  onResendOtp,
  onChangePhone,
  resendCooldownSec,
  loading,
}: VerificationScreenProps) {
  const digits = otpCode.slice(0, 6).split('');

  return (
    <form onSubmit={onVerifyOtp} className="space-y-4">
      <div className="rounded-xl bg-[#FAF9FA] dark:bg-[#100E14] border border-black/8 dark:border-white/10 p-3.5 text-xs space-y-1.5">
        <div className="flex items-center gap-2 font-medium text-[#171419] dark:text-white">
          <ShieldCheck className="w-4 h-4 text-[#6B2D5C] dark:text-[#DFB5D5] shrink-0" />
          <span>Vérification SMS obligatoire</span>
        </div>
        <p className="text-[#6E6474] dark:text-[#9A91A1] leading-relaxed">
          Saisissez le code à 6 chiffres envoyé par SMS au{' '}
          <span className="font-mono-tabular font-semibold text-[#171419] dark:text-white">
            {phoneE164}
          </span>{' '}
          ({country.flag} {country.name}).
        </p>
      </div>

      <div className="space-y-2.5">
        <label
          htmlFor="prunelle-otp-input"
          className="block text-xs font-medium text-[#171419] dark:text-white"
        >
          Code de vérification SMS à 6 chiffres
        </label>

        {/* Visual 6-digit slots */}
        <div className="grid grid-cols-6 gap-2" aria-hidden="true">
          {Array.from({ length: 6 }).map((_, idx) => {
            const char = digits[idx] || '';
            const isActive = idx === Math.min(digits.length, 5);
            return (
              <div
                key={idx}
                className={`h-11 rounded-xl border flex items-center justify-center font-mono-tabular text-base font-semibold transition-colors ${
                  char
                    ? 'bg-[#F3EAF1] dark:bg-[#2B1E2A] border-[#6B2D5C]/50 dark:border-[#DFB5D5]/50 text-[#171419] dark:text-white'
                    : isActive
                    ? 'bg-[#FAF9FA] dark:bg-[#100E14] border-[#6B2D5C]/35 dark:border-[#DFB5D5]/35 text-[#7D7383]'
                    : 'bg-[#FAF9FA] dark:bg-[#100E14] border-black/10 dark:border-white/10 text-[#7D7383]'
                }`}
              >
                {char || '•'}
              </div>
            );
          })}
        </div>

        <input
          id="prunelle-otp-input"
          type="text"
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="\d{6}"
          maxLength={6}
          required
          autoFocus
          value={otpCode}
          onChange={(e) => onOtpCodeChange(e.target.value.replace(/\D/g, '').slice(0, 6))}
          placeholder="Saisir le code (ex : 123456)"
          className="w-full min-h-[46px] px-4 py-2.5 rounded-xl bg-[#FAF9FA] dark:bg-[#100E14] border border-black/10 dark:border-white/10 text-center text-base tracking-[0.28em] font-mono-tabular focus:outline-none focus:ring-2 focus:ring-[#6B2D5C]/40"
        />
      </div>

      <button
        type="submit"
        disabled={loading || otpCode.length < 6}
        className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-[#6B2D5C] hover:bg-[#5A244D] text-white text-sm font-medium flex items-center justify-center gap-2 transition-colors disabled:opacity-50"
      >
        <span>{loading ? 'Vérification...' : 'Valider le code SMS'}</span>
      </button>

      <div className="flex items-center justify-between gap-2 pt-1">
        <button
          type="button"
          disabled={resendCooldownSec > 0 || loading}
          onClick={onResendOtp}
          className="text-xs font-medium text-[#6B2D5C] dark:text-[#DFB5D5] hover:underline disabled:opacity-50 disabled:no-underline flex items-center gap-1"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          <span>
            {resendCooldownSec > 0
              ? `Renvoyer un code (${resendCooldownSec}s)`
              : 'Renvoyer un nouveau code'}
          </span>
        </button>

        <button
          type="button"
          onClick={onChangePhone}
          className="text-xs text-[#6E6474] dark:text-[#9A91A1] hover:underline"
        >
          Changer de numéro
        </button>
      </div>
    </form>
  );
}
