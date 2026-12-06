const base = 0x1_40_00_00_00;

export const builds = {
    'Definitive Edition': {
        path: 'DefEd/bin/EoCApp.exe',
        sha256: '1d14a07cb7f22eba64559789f826c9fc3a6c54c420fe6f1c8532316b5e33a33d',
        base,
        classic: false,
        variance: [0x1_CA_A6_3B, 0x1_CA_A6_62],
        packet: [0x1_CA_A6_7B, 0x1_CA_A7_13],
        roundImport: 0x1_F9_65_28,
        boost: 0x1_C9_21_D0,
        ceil: 0x1_F1_DE_1E,
        ability: [0x1_C8_8A_76, 0x1_C8_8A_92],
    },
    Classic: {
        path: 'Classic/EoCApp.exe',
        sha256: 'effbb37d738329372e7285d2388bccc051f363e75523e333e5f67d1fbb00dd2b',
        base,
        classic: true,
        variance: [0x1_8E_79_A8, 0x1_8E_79_CF],
        packet: [0x1_8E_79_E8, 0x1_8E_7A_80],
        roundImport: 0x1_B5_13_60,
        boost: 0x1_85_14_C0,
        ceil: 0x1_AD_67_B8,
        ability: [0x1_85_88_B1, 0x1_85_88_CF],
    },
};
