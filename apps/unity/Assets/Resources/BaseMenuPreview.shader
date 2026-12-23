Shader "ElementalTactics/BaseMenuPreview"
{
    Properties
    {
        _Color ("Color", Color) = (1, 1, 1, 1)
        _Glossiness ("Gloss", Range(0, 1)) = 0.3
    }

    SubShader
    {
        Tags { "RenderType" = "Opaque" }
        Pass
        {
            ZWrite On

            CGPROGRAM
            #pragma vertex Vert
            #pragma fragment Frag
            #include "UnityCG.cginc"

            fixed4 _Color;
            half _Glossiness;

            struct Surface
            {
                float4 position : SV_POSITION;
                half3 normal : TEXCOORD0;
            };

            Surface Vert(appdata_base input)
            {
                Surface output;
                output.position = UnityObjectToClipPos(input.vertex);
                output.normal = UnityObjectToWorldNormal(input.normal);
                return output;
            }

            fixed4 Frag(Surface input) : SV_Target
            {
                half3 normal = normalize(input.normal);
                half light = saturate(dot(normal, normalize(half3(-0.45, 0.8, -0.55))));
                half fill = saturate(dot(normal, half3(0.65, 0.35, 0.35)));
                half shine = pow(saturate(dot(normal, half3(-0.2, 0.36, -0.88))), 16) * _Glossiness;
                return fixed4(_Color.rgb * (0.48 + 0.57 * light + 0.16 * fill) + shine * 0.20, 1);
            }
            ENDCG
        }
    }
}
