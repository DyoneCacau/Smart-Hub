import { useState } from 'react';
import {
  Mail,
  MoreHorizontal,
  Phone,
  StickyNote,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { useQueryClient } from '@tanstack/react-query';
import { format } from 'date-fns';
import { remoteDb } from '@/integrations/supabase/remoteDb';
import { CRM_STAGES, type CrmLead, type CrmLeadStage } from '@/types/crm';
import { toast } from 'sonner';
import { contactDisplayName, leadWhatsAppUrl, whatsappContactMessage } from '@/lib/personName';
import { cn } from '@/lib/utils';

const CONTACT_RESULTS = [
  { id: 'contacted', label: 'Contato realizado' },
  { id: 'no_answer', label: 'Não respondeu' },
  { id: 'invalid_number', label: 'Número inválido' },
  { id: 'callback', label: 'Retornar depois' },
  { id: 'interested', label: 'Interessado' },
  { id: 'not_interested', label: 'Não interessado' },
  { id: 'schedule_requested', label: 'Agendamento solicitado' },
] as const;

function digitsPhone(phone: string | null | undefined): string {
  return (phone || '').replace(/\D/g, '');
}

export function WhatsAppMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
      <path
        fill="currentColor"
        d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.435 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413z"
      />
    </svg>
  );
}

interface CrmLeadQuickActionsProps {
  lead: CrmLead;
  clinicName?: string;
  userName?: string;
  canEdit?: boolean;
  afterContactStage?: CrmLeadStage | null;
  onMoved?: (stage: CrmLeadStage) => void;
  onEdit?: () => void;
  className?: string;
}

export function CrmLeadQuickActions({
  lead,
  clinicName = 'clínica',
  userName = 'equipe',
  canEdit = false,
  afterContactStage = 'contact',
  onMoved,
  onEdit,
  className,
}: CrmLeadQuickActionsProps) {
  const phone = digitsPhone(lead.phone);
  const [contactOpen, setContactOpen] = useState(false);
  const [notes, setNotes] = useState('');
  const [result, setResult] = useState<string>('contacted');
  const [moveTo, setMoveTo] = useState<string>('keep');
  const [saving, setSaving] = useState(false);

  const queryClient = useQueryClient();

  /** Histórico de contatos fica nas observações do card, com data e resultado. */
  const appendToNotes = async (line: string) => {
    const { data: current, error: readError } = await remoteDb
      .from('crm_leads')
      .select('notes')
      .eq('id', lead.id)
      .single();
    if (readError) throw readError;
    const previous = ((current as { notes: string | null } | null)?.notes || '').trim();
    const stamp = format(new Date(), 'dd/MM HH:mm');
    const { error } = await remoteDb
      .from('crm_leads')
      .update({ notes: [previous, `[${stamp}] ${line}`].filter(Boolean).join('\n') })
      .eq('id', lead.id);
    if (error) throw error;
    await queryClient.invalidateQueries({ queryKey: ['crm-leads'] });
  };

  const openWhatsApp = async (e: React.MouseEvent) => {
    e.stopPropagation();
    e.preventDefault();
    if (!phone) {
      toast.error('Lead sem telefone válido.');
      return;
    }
    const url = leadWhatsAppUrl(
      phone,
      whatsappContactMessage({
        leadName: lead.name || 'olá',
        userName: contactDisplayName(userName),
        clinicName,
      }),
    );
    if (!url) {
      toast.error('Lead sem telefone válido.');
      return;
    }
    window.open(url, '_blank', 'noopener,noreferrer');
    toast.success('WhatsApp aberto. Registre o contato após o atendimento.');
  };

  const callPhone = (e: React.MouseEvent) => {
    e.stopPropagation();
    e.preventDefault();
    if (!phone) return;
    window.location.href = `tel:${phone}`;
  };

  const sendEmail = (e: React.MouseEvent) => {
    e.stopPropagation();
    e.preventDefault();
    if (!lead.email) {
      toast.error('Lead sem e-mail.');
      return;
    }
    window.location.href = `mailto:${lead.email}`;
  };

  const saveContact = async () => {
    setSaving(true);
    try {
      const resultLabel = CONTACT_RESULTS.find((r) => r.id === result)?.label ?? 'Contato';
      await appendToNotes(notes.trim() ? `${resultLabel}: ${notes.trim()}` : resultLabel);

      if (moveTo !== 'keep' && onMoved) {
        onMoved(moveTo as CrmLeadStage);
      }

      toast.success('Contato registrado.');
      setContactOpen(false);
      setNotes('');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Não foi possível registrar.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className={cn('flex items-center gap-1', className)}
      onPointerDown={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
    >
      {phone && (
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="h-8 gap-1.5 border-[#25D366]/40 px-2 text-[#128C7E] hover:bg-[#25D366]/10 hover:text-[#128C7E]"
          aria-label="Abrir WhatsApp"
          onClick={openWhatsApp}
        >
          <WhatsAppMark className="h-4 w-4" />
          WhatsApp
        </Button>
      )}
      {phone && (
        <Button
          type="button"
          size="icon"
          variant="ghost"
          className="h-8 w-8"
          aria-label="Ligar"
          onClick={callPhone}
        >
          <Phone className="h-4 w-4" />
        </Button>
      )}
      {lead.email && (
        <Button
          type="button"
          size="icon"
          variant="ghost"
          className="hidden h-8 w-8 sm:inline-flex"
          aria-label="Enviar e-mail"
          onClick={sendEmail}
        >
          <Mail className="h-4 w-4" />
        </Button>
      )}

      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            size="icon"
            variant="ghost"
            className="h-8 w-8"
            aria-label="Mais ações"
          >
            <MoreHorizontal className="h-4 w-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" onClick={(e) => e.stopPropagation()}>
          {canEdit && (
            <DropdownMenuItem
              onClick={() => {
                setMoveTo(lead.stage === 'new' && afterContactStage ? afterContactStage : 'keep');
                setContactOpen(true);
              }}
            >
              <StickyNote className="mr-2 h-4 w-4" />
              Registrar contato
            </DropdownMenuItem>
          )}
          {onEdit && (
            <DropdownMenuItem onClick={onEdit}>Editar lead</DropdownMenuItem>
          )}
          {phone && (
            <DropdownMenuItem onClick={openWhatsApp}>Abrir WhatsApp</DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>

      <Dialog open={contactOpen} onOpenChange={setContactOpen}>
        <DialogContent
          className="sm:max-w-md"
          onClick={(e) => e.stopPropagation()}
          onPointerDown={(e) => e.stopPropagation()}
        >
          <DialogHeader>
            <DialogTitle>Registrar contato realizado</DialogTitle>
          </DialogHeader>
          <div className="space-y-3 py-2">
            <div className="space-y-1.5">
              <Label>Resultado</Label>
              <Select value={result} onValueChange={setResult}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {CONTACT_RESULTS.map((r) => (
                    <SelectItem key={r.id} value={r.id}>
                      {r.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label>Observação</Label>
              <Textarea
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                rows={3}
                placeholder="Resumo do contato (opcional)"
              />
            </div>
            <div className="space-y-1.5">
              <Label>Mover card</Label>
              <Select value={moveTo} onValueChange={setMoveTo}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="keep">Manter na etapa atual</SelectItem>
                  {CRM_STAGES.filter((s) => s.id !== lead.stage).map((s) => (
                    <SelectItem key={s.id} value={s.id}>
                      Mover para {s.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setContactOpen(false)}>
              Cancelar
            </Button>
            <Button disabled={saving} onClick={() => void saveContact()}>
              Salvar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
