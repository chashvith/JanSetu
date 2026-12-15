import type { Report } from '../App';
import { distanceKm } from './geo';

export interface ReportSuggestion {
  issueType: string;
  issueLabel: string;
  department: string;
  matchedKeywords: string[];
}

const issuePatterns: Array<{
  issueType: string;
  issueLabel: string;
  department: string;
  keywords: string[];
}> = [
  {
    issueType: 'road',
    issueLabel: 'Road issue',
    department: 'GBA Roads & Infrastructure',
    keywords: ['pothole', 'road', 'pavement', 'footpath', 'sidewalk', 'crack', 'asphalt'],
  },
  {
    issueType: 'garbage',
    issueLabel: 'Garbage',
    department: 'BSWML (Solid Waste)',
    keywords: ['garbage', 'waste', 'trash', 'dump', 'overflowing bin', 'collection'],
  },
  {
    issueType: 'streetlight',
    issueLabel: 'Streetlight',
    department: 'BESCOM',
    keywords: ['streetlight', 'street light', 'lamp', 'dark', 'lighting'],
  },
  {
    issueType: 'water',
    issueLabel: 'Water issue',
    department: 'BWSSB',
    keywords: ['water', 'pipe', 'leak', 'supply', 'pressure'],
  },
  {
    issueType: 'drainage',
    issueLabel: 'Drainage',
    department: 'GBA Storm Water Drains',
    keywords: ['drainage', 'drain', 'sewer', 'flood', 'blockage', 'stormwater', 'waterlogging'],
  },
];

function matchingKeywords(text: string, keywords: string[]): string[] {
  const normalizedText = ` ${text.toLowerCase().replace(/[^a-z0-9]+/g, ' ')} `;
  return keywords.filter(keyword => {
    const normalizedKeyword = keyword.toLowerCase().replace(/[^a-z0-9]+/g, ' ');
    return normalizedText.includes(` ${normalizedKeyword} `);
  });
}

export function suggestReportClassification(description: string): ReportSuggestion | null {
  const matches = issuePatterns
    .map(pattern => ({
      pattern,
      matchedKeywords: matchingKeywords(description, pattern.keywords),
    }))
    .filter(match => match.matchedKeywords.length > 0)
    .sort((a, b) => b.matchedKeywords.length - a.matchedKeywords.length);

  const bestMatch = matches[0];
  if (!bestMatch) return null;

  return {
    issueType: bestMatch.pattern.issueType,
    issueLabel: bestMatch.pattern.issueLabel,
    department: bestMatch.pattern.department,
    matchedKeywords: bestMatch.matchedKeywords,
  };
}

function descriptionTerms(text: string): Set<string> {
  return new Set(
    text.toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter(term => term.length >= 4),
  );
}

export interface PotentialDuplicate {
  report: Report;
  distanceMeters: number;
}

export function findPotentialDuplicates(
  reports: Report[],
  issueType: string,
  description: string,
  coordinates: { lat: number; lng: number },
): PotentialDuplicate[] {
  if (!issueType || !description.trim()) return [];

  const candidateTerms = descriptionTerms(description);
  if (candidateTerms.size < 2) return [];

  return reports
    .filter(report => report.type === issueType && report.status !== 'resolved')
    .map(report => {
      const distanceMeters = distanceKm(coordinates, report.coordinates) * 1000;
      const reportTerms = descriptionTerms(`${report.title} ${report.description}`);
      const sharedTerms = [...candidateTerms].filter(term => reportTerms.has(term)).length;
      const similarity = sharedTerms / Math.min(candidateTerms.size, reportTerms.size || 1);
      return { report, distanceMeters, sharedTerms, similarity };
    })
    .filter(match =>
      match.distanceMeters <= 300 &&
      match.sharedTerms >= 2 &&
      match.similarity >= 0.2
    )
    .sort((a, b) => a.distanceMeters - b.distanceMeters)
    .slice(0, 3)
    .map(({ report, distanceMeters }) => ({ report, distanceMeters: Math.round(distanceMeters) }));
}

export function generateInsights(reports: Report[]) {
  const resolvedReports = reports.filter(report => report.status === 'resolved');
  const timedResolutions = resolvedReports
    .map(report => {
      if (!report.resolvedAt) return null;
      const resolvedAt = new Date(report.resolvedAt).getTime();
      const createdAt = report.timestamp.getTime();
      const hours = (resolvedAt - createdAt) / (1000 * 60 * 60);
      return Number.isFinite(hours) && hours >= 0 ? hours : null;
    })
    .filter((hours): hours is number => hours !== null);

  const issueTypeCounts = reports.reduce<Record<string, number>>((counts, report) => {
    counts[report.type] = (counts[report.type] ?? 0) + 1;
    return counts;
  }, {});

  return {
    totalReports: reports.length,
    resolvedCount: resolvedReports.length,
    resolvedPercentage: reports.length
      ? Math.round((resolvedReports.length / reports.length) * 100)
      : null,
    averageResolutionHours: timedResolutions.length
      ? timedResolutions.reduce((sum, hours) => sum + hours, 0) / timedResolutions.length
      : null,
    timedResolutionCount: timedResolutions.length,
    topIssueTypes: Object.entries(issueTypeCounts)
      .map(([type, count]) => ({ type, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 5),
  };
}
