import User from '../models/User.js';
import CONSULTATION_PRICING from '../config/consultationPricing.js';

export interface ConsultationPricingValues {
    chat: number;
    voice: number;
    video: number;
}

export interface ResolvedDoctorPricing {
    practiceType: 'hospital' | 'clinic';
    managedByHospital: boolean;
    pricingConfigured: boolean;
    pricing: ConsultationPricingValues | null;
    effectivePricing: ConsultationPricingValues;
    hospitalId: string | null;
    hospitalName: string;
}

const isValidFee = (val: unknown): val is number =>
    typeof val === 'number' && Number.isFinite(val) && val >= 0;

const hasConfiguredFees = (pricing: any): boolean =>
    Boolean(
        pricing &&
        (isValidFee(pricing.chat) || isValidFee(pricing.voice) || isValidFee(pricing.video))
    );

/**
 * Resolves consultation pricing for a doctor based on their practiceType.
 * - Hospital doctors inherit pricing from their linked hospital User document.
 * - Clinic doctors use their own configured consultationPricing.
 */
export const resolveDoctorPricing = async (doctor: any): Promise<ResolvedDoctorPricing> => {
    const practiceType: 'hospital' | 'clinic' =
        doctor?.practiceType === 'hospital' ? 'hospital' : 'clinic';

    if (practiceType === 'hospital') {
        const hospital = doctor?.hospitalId
            ? await User.findById(doctor.hospitalId).select('hospitalName fullName consultationPricing')
            : null;
        const dPricing = doctor?.consultationPricing;
        const hPricing = hospital?.consultationPricing;
        const perDoctorConfigured = hasConfiguredFees(dPricing);
        const hospitalConfigured = hasConfiguredFees(hPricing);
        const configured = perDoctorConfigured || hospitalConfigured;
        const sourcePricing = perDoctorConfigured ? dPricing : hPricing;

        const resolvedPricing: ConsultationPricingValues | null = configured
            ? {
                  chat: isValidFee(sourcePricing?.chat) ? sourcePricing.chat : CONSULTATION_PRICING.chat,
                  voice: isValidFee(sourcePricing?.voice) ? sourcePricing.voice : CONSULTATION_PRICING.voice,
                  video: isValidFee(sourcePricing?.video) ? sourcePricing.video : CONSULTATION_PRICING.video,
              }
            : null;

        return {
            practiceType: 'hospital',
            managedByHospital: true,
            pricingConfigured: configured,
            pricing: resolvedPricing,
            effectivePricing: resolvedPricing || { ...CONSULTATION_PRICING },
            hospitalId: doctor?.hospitalId ? String(doctor.hospitalId) : null,
            hospitalName: hospital?.hospitalName || hospital?.fullName || doctor?.hospitalName || '',
        };
    }

    const cPricing = doctor?.consultationPricing;
    const configured = hasConfiguredFees(cPricing);
    const resolvedPricing: ConsultationPricingValues = {
        chat: isValidFee(cPricing?.chat) ? cPricing.chat : CONSULTATION_PRICING.chat,
        voice: isValidFee(cPricing?.voice) ? cPricing.voice : CONSULTATION_PRICING.voice,
        video: isValidFee(cPricing?.video) ? cPricing.video : CONSULTATION_PRICING.video,
    };

    return {
        practiceType: 'clinic',
        managedByHospital: false,
        pricingConfigured: configured,
        pricing: resolvedPricing,
        effectivePricing: resolvedPricing,
        hospitalId: null,
        hospitalName: doctor?.clinicName || doctor?.hospitalName || '',
    };
};

