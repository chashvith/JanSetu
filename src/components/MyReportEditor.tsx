import { useState } from 'react';
import type { FormEvent } from 'react';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './ui/select';
import { Textarea } from './ui/textarea';
import type { Report } from '../App';
import { ReportLocationPicker } from './ReportLocationPicker';
import { nearestArea } from '../utils/geo';
import type { ReportUpdateInput } from '../utils/api';
import { toast } from 'sonner';
import { Language, translations, translateIssueType } from './translations';

interface MyReportEditorProps {
  report: Report;
  language: Language;
  onSave: (update: ReportUpdateInput) => Promise<Report>;
  onCancel: () => void;
}

const reportTypes = ['road', 'garbage', 'water', 'streetlight', 'drainage', 'other'];

export function MyReportEditor({ report, language, onSave, onCancel }: MyReportEditorProps) {
  const [title, setTitle] = useState(report.title);
  const [description, setDescription] = useState(report.description);
  const [type, setType] = useState(report.type);
  const [severity, setSeverity] = useState(report.severity);
  const [ward, setWard] = useState(report.ward);
  const [street, setStreet] = useState(report.street);
  const [coordinates, setCoordinates] = useState(report.coordinates);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState('');
  const t = translations[language];

  const handleCoordinatesChange = (nextCoordinates: Report['coordinates']) => {
    setCoordinates(nextCoordinates);
    setWard(nearestArea(nextCoordinates).name);
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError('');
    setIsSaving(true);
    try {
      await onSave({
        title,
        description,
        type,
        severity,
        ward,
        street,
        coordinates,
      });
      toast.success(t.reportUpdated);
      onCancel();
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : t.pleaseTryAgain);
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <form onSubmit={event => void handleSubmit(event)} className="mt-4 space-y-3 rounded-xl bg-[#faf9fc] p-3">
      <label className="block space-y-1 text-xs font-medium">
        {t.editorTitle}
        <Input value={title} onChange={event => setTitle(event.target.value)} maxLength={200} required />
      </label>
      <label className="block space-y-1 text-xs font-medium">
        {t.editorDescription}
        <Textarea value={description} onChange={event => setDescription(event.target.value)} maxLength={5000} rows={3} required />
      </label>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block space-y-1 text-xs font-medium">
          {t.editorIssueType}
          <Select value={type} onValueChange={setType}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent>
              {reportTypes.map(reportType => (
                <SelectItem key={reportType} value={reportType}>
                  {translateIssueType(reportType, t)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </label>
        <label className="block space-y-1 text-xs font-medium">
          {t.editorSeverity}
          <Input
            type="number"
            min={1}
            max={10}
            value={severity}
            onChange={event => setSeverity(Number(event.target.value))}
            required
          />
        </label>
      </div>
      <label className="block space-y-1 text-xs font-medium">
        {t.streetLandmark}
        <Input value={street} onChange={event => setStreet(event.target.value)} maxLength={200} required />
      </label>
      <div className="space-y-2">
        <p className="text-xs font-medium">{t.correctLocation}</p>
        <ReportLocationPicker coordinates={coordinates} onChange={handleCoordinatesChange} />
        <p className="font-mono text-xs text-muted-foreground">
          {coordinates.lat.toFixed(6)}, {coordinates.lng.toFixed(6)}
        </p>
      </div>
      {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
      <div className="flex justify-end gap-2">
        <Button type="button" size="sm" variant="outline" onClick={onCancel} disabled={isSaving}>
          {t.cancel}
        </Button>
        <Button type="submit" size="sm" disabled={isSaving}>
          {isSaving ? t.saving : t.saveChanges}
        </Button>
      </div>
    </form>
  );
}
