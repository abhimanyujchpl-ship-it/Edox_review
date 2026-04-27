// @ts-nocheck
import { useState, useEffect, useCallback, useRef } from 'react';
import { useCompany } from '../contexts/CompanyContext';
import api from '../lib/api';
import { Upload, Download, Trash2, File, FileText, Image, Archive, Search } from 'lucide-react';

const fileTypeIcons: Record<string, any> = {
  pdf: FileText,
  xlsx: FileText,
  xls: FileText,
  docx: FileText,
  doc: FileText,
  csv: FileText,
  jpg: Image,
  jpeg: Image,
  png: Image,
  gif: Image,
  zip: Archive,
  rar: Archive,
};

export default function DocumentsPage() {
  const { selectedCompanyId } = useCompany();
  const [documents, setDocuments] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [stats, setStats] = useState<any>(null);
  const [searchTerm, setSearchTerm] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [entityFilter, setEntityFilter] = useState('');
  const [uploading, setUploading] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const fetchDocuments = useCallback(async () => {
    if (!selectedCompanyId) return;
    setLoading(true);
    try {
      const { data } = await api.get('/documents/list', {
        params: {
          company_id: selectedCompanyId,
          search: searchTerm || undefined,
          category: categoryFilter || undefined,
          entity_type: entityFilter || undefined,
        },
      });
      setDocuments(data);
    } catch (e) { console.error(e); }
    setLoading(false);
  }, [selectedCompanyId, searchTerm, categoryFilter, entityFilter]);

  const fetchStats = useCallback(async () => {
    if (!selectedCompanyId) return;
    try {
      const { data } = await api.get('/documents/stats/summary', { params: { company_id: selectedCompanyId } });
      setStats(data);
    } catch (e) { console.error(e); }
  }, [selectedCompanyId]);

  useEffect(() => { fetchDocuments(); fetchStats(); }, [fetchDocuments, fetchStats]);

  const uploadFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !selectedCompanyId) return;
    setUploading(true);
    const formData = new FormData();
    formData.append('file', file);
    formData.append('company_id', String(selectedCompanyId));
    formData.append('title', file.name);
    formData.append('entity_type', 'general');
    try {
      await api.post('/documents/upload', formData, { headers: { 'Content-Type': 'multipart/form-data' } });
      fetchDocuments();
      fetchStats();
    } catch (e: any) {
      alert(e.response?.data?.detail || 'Upload failed');
    }
    setUploading(false);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const deleteDoc = async (id: number) => {
    if (!confirm('Delete this document?')) return;
    try { await api.delete(`/documents/${id}`); fetchDocuments(); fetchStats(); } catch (e) { console.error(e); }
  };

  const downloadDoc = (id: number) => {
    window.open(`/api/documents/${id}/download`, '_blank');
  };

  const formatSize = (bytes: number) => {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  };

  return (
    <div className="space-y-5 max-w-5xl mx-auto">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-lg font-bold text-slate-800">Documents</h1>
          <p className="text-xs text-slate-500">Upload and manage supporting documents</p>
        </div>
        <div>
          <input type="file" ref={fileInputRef} onChange={uploadFile} className="hidden" />
          <button onClick={() => fileInputRef.current?.click()} disabled={uploading} className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-teal-600 text-white hover:bg-teal-700 disabled:opacity-50">
            <Upload className="w-3.5 h-3.5" /> {uploading ? 'Uploading...' : 'Upload'}
          </button>
        </div>
      </div>

      {/* Stats */}
      {stats && (
        <div className="grid grid-cols-3 gap-3">
          <div className="bg-white rounded-xl border border-slate-200 p-3">
            <p className="text-xs text-slate-500">Total Documents</p>
            <p className="text-xl font-bold text-slate-800">{stats.total_documents}</p>
          </div>
          <div className="bg-white rounded-xl border border-slate-200 p-3">
            <p className="text-xs text-slate-500">Total Size</p>
            <p className="text-xl font-bold text-slate-800">{stats.total_size_mb} MB</p>
          </div>
          <div className="bg-white rounded-xl border border-slate-200 p-3">
            <p className="text-xs text-slate-500">File Types</p>
            <div className="flex flex-wrap gap-1 mt-1">
              {Object.entries(stats.by_type || {}).map(([type, count]: [string, any]) => (
                <span key={type} className="px-1.5 py-0.5 bg-slate-100 text-slate-600 rounded text-[10px]">.{type} ({count})</span>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-400" />
          <input type="text" value={searchTerm} onChange={e => setSearchTerm(e.target.value)} placeholder="Search documents..." className="w-full text-xs border border-slate-200 rounded-lg pl-8 pr-3 py-1.5" />
        </div>
        <select value={categoryFilter} onChange={e => setCategoryFilter(e.target.value)} className="text-xs border border-slate-200 rounded-lg px-3 py-1.5">
          <option value="">All Categories</option>
          <option value="invoice">Invoice</option>
          <option value="agreement">Agreement</option>
          <option value="supporting">Supporting</option>
          <option value="receipt">Receipt</option>
          <option value="other">Other</option>
        </select>
        <select value={entityFilter} onChange={e => setEntityFilter(e.target.value)} className="text-xs border border-slate-200 rounded-lg px-3 py-1.5">
          <option value="">All Types</option>
          <option value="voucher">Voucher</option>
          <option value="ledger">Ledger</option>
          <option value="note">Note</option>
          <option value="adjustment">Adjustment</option>
          <option value="general">General</option>
        </select>
      </div>

      {/* Documents List */}
      <div className="bg-white rounded-xl border border-slate-200 divide-y divide-slate-100">
        {loading ? (
          <div className="text-center py-8 text-slate-400 text-sm">Loading...</div>
        ) : documents.length === 0 ? (
          <div className="text-center py-8 text-slate-400 text-sm">No documents found</div>
        ) : documents.map(doc => {
          const Icon = fileTypeIcons[doc.file_type] || File;
          return (
            <div key={doc.id} className="flex items-center justify-between px-4 py-3 hover:bg-slate-50">
              <div className="flex items-center gap-3 min-w-0">
                <Icon className="w-4 h-4 text-slate-400 flex-shrink-0" />
                <div className="min-w-0">
                  <p className="text-sm font-medium text-slate-700 truncate">{doc.title}</p>
                  <p className="text-xs text-slate-500">
                    .{doc.file_type} â€¢ {formatSize(doc.file_size)} â€¢ {doc.entity_type}
                    {doc.category && <span> â€¢ {doc.category}</span>}
                    {doc.uploaded_by && <span> â€¢ by {doc.uploaded_by}</span>}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-1 flex-shrink-0">
                <button onClick={() => downloadDoc(doc.id)} title="Download" className="p-1.5 rounded hover:bg-blue-50 text-blue-600"><Download className="w-3.5 h-3.5" /></button>
                <button onClick={() => deleteDoc(doc.id)} title="Delete" className="p-1.5 rounded hover:bg-red-50 text-red-600"><Trash2 className="w-3.5 h-3.5" /></button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

