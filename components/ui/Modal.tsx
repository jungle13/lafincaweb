'use client';

import { useEffect, useState, ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';

interface ModalProps {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  icon?: ReactNode;
  children: ReactNode;
  maxWidth?: string;
}

export default function Modal({
  isOpen,
  onClose,
  title,
  icon,
  children,
  maxWidth = 'max-w-xl',
}: ModalProps) {
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
    if (isOpen) {
      document.body.style.overflow = 'hidden';
      const handleKeyDown = (e: KeyboardEvent) => {
        if (e.key === 'Escape') onClose();
      };
      window.addEventListener('keydown', handleKeyDown);
      return () => {
        document.body.style.overflow = 'unset';
        window.removeEventListener('keydown', handleKeyDown);
      };
    } else {
      document.body.style.overflow = 'unset';
    }
  }, [isOpen, onClose]);

  if (!mounted || !isOpen) return null;

  return createPortal(
    <div className="fixed inset-0 z-[9999] flex items-end sm:items-center justify-center p-0 sm:p-4">
      {/* Full-Screen Backdrop con desenfoque profesional */}
      <div 
        className="fixed inset-0 bg-slate-950/65 backdrop-blur-sm z-0 transition-opacity animate-in fade-in duration-200"
        onClick={onClose}
      />

      {/* Modal Dialog Card: Estética Editorial 1px ELIANA, responsive mobile bottom-sheet */}
      <div 
        className={`relative z-10 isolate bg-[#FFFFFF] rounded-none border border-[#E4E4E7] w-full ${maxWidth} max-h-[92dvh] sm:max-h-[90dvh] flex flex-col p-4 sm:p-6 pb-[max(1rem,env(safe-area-inset-bottom))] animate-in fade-in zoom-in-95 duration-200 font-normal overflow-hidden`}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Mobile Swipe/Pull Handle indicator */}
        <div className="w-10 h-1 bg-[#E4E4E7] mx-auto mb-2.5 sm:hidden shrink-0" />

        {/* Header Editorial 1px */}
        <div className="flex items-center justify-between border-b border-[#E4E4E7] pb-3 shrink-0">
          <div className="flex items-center gap-2.5 text-[#111111] font-bold text-sm md:text-base truncate pr-2">
            {icon}
            <span className="truncate">{title}</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 border border-[#E4E4E7] bg-[#FAFAFA] flex items-center justify-center text-[#52525B] hover:text-[#111111] hover:bg-white transition-colors cursor-pointer shrink-0"
            aria-label="Cerrar modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Content con scroll interno y espaciado generoso */}
        <div className="overflow-y-auto flex-1 mt-4 pr-1 custom-scrollbar">
          {children}
        </div>
      </div>
    </div>,
    document.body
  );
}
