import React, { useState, useEffect } from 'react';
import { X } from 'lucide-react';
import type { CategoryMeta, Transaction, TransactionType } from '../types';

interface TransactionModalProps {
  open: boolean;
  editingTx: Transaction | null;
  categories: CategoryMeta[];
  onClose: () => void;
  onSave: (payload: {
    id?: number;
    type: TransactionType;
    amount: number;
    category: string;
    title: string;
    notes: string;
    occurred_at: string;
  }) => Promise<void>;
}

export const TransactionModal: React.FC<TransactionModalProps> = ({
  open,
  editingTx,
  categories,
  onClose,
  onSave,
}) => {
  const [type, setType] = useState<TransactionType>('expense');
  const [title, setTitle] = useState('');
  const [amount, setAmount] = useState('');
  const [category, setCategory] = useState('Food & Dining');
  const [occurredAt, setOccurredAt] = useState(new Date().toISOString().slice(0, 10));
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (editingTx) {
      setType(editingTx.type);
      setTitle(editingTx.title);
      setAmount(String(editingTx.amount));
      setCategory(editingTx.category);
      setOccurredAt(editingTx.occurred_at);
      setNotes(editingTx.notes || '');
    } else {
      setType('expense');
      setTitle('');
      setAmount('');
      setCategory('Food & Dining');
      setOccurredAt(new Date().toISOString().slice(0, 10));
      setNotes('');
    }
  }, [editingTx, open]);

  if (!open) return null;

  const matchingCategories = categories.filter((c) => c.type === type);

  const handleTypeChange = (nextType: TransactionType) => {
    setType(nextType);
    const first = categories.find((c) => c.type === nextType);
    if (first) setCategory(first.id);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const numAmount = Number(amount);
    if (!title.trim() || !Number.isFinite(numAmount) || numAmount <= 0) return;
    setSubmitting(true);
    try {
      await onSave({
        id: editingTx?.id,
        type,
        amount: numAmount,
        category,
        title: title.trim(),
        notes: notes.trim(),
        occurred_at: occurredAt,
      });
      onClose();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h3>{editingTx ? `Edit Entry #${editingTx.id}` : 'Log Income or Expense'}</h3>
          <button type="button" className="icon-close" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="modal-form">
          <div className="type-toggle">
            <button
              type="button"
              className={type === 'expense' ? 'active-expense' : ''}
              onClick={() => handleTypeChange('expense')}
            >
              Expense
            </button>
            <button
              type="button"
              className={type === 'income' ? 'active-income' : ''}
              onClick={() => handleTypeChange('income')}
            >
              Income
            </button>
          </div>

          <label>
            <span>Title</span>
            <input
              type="text"
              placeholder={type === 'expense' ? 'e.g. Neighborhood Groceries' : 'e.g. Consulting Retainer'}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              required
            />
          </label>

          <div className="form-two-col">
            <label>
              <span>Amount (₹)</span>
              <input
                type="number"
                min="0.01"
                step="0.01"
                placeholder="0.00"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                required
              />
            </label>
            <label>
              <span>Date</span>
              <input type="date" value={occurredAt} onChange={(e) => setOccurredAt(e.target.value)} required />
            </label>
          </div>

          <label>
            <span>Category</span>
            <select value={category} onChange={(e) => setCategory(e.target.value)}>
              {matchingCategories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.id}
                </option>
              ))}
            </select>
          </label>

          <label>
            <span>Notes (Optional)</span>
            <input
              type="text"
              placeholder="Context for your reliable audit log"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
          </label>

          <div className="modal-actions">
            <button type="button" className="btn-ghost" onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className="btn-primary" disabled={submitting}>
              {submitting ? 'Saving to MongoDB...' : editingTx ? 'Save Changes' : 'Log Entry'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
