Shader "ElementalTactics/BaseAimOutline"
{
    SubShader
    {
        Tags { "Queue" = "Transparent+10" "RenderType" = "Transparent" }
        Blend SrcAlpha OneMinusSrcAlpha
        Cull Off
        ZWrite Off

        Pass
        {
            CGPROGRAM
            #pragma vertex Vert
            #pragma fragment Frag
            #include "UnityCG.cginc"

            struct Vertex
            {
                float4 position : POSITION;
                fixed4 color : COLOR;
            };

            struct Fragment
            {
                float4 position : SV_POSITION;
                fixed4 color : COLOR;
            };

            Fragment Vert(Vertex vertex)
            {
                Fragment result;
                result.position = UnityObjectToClipPos(vertex.position);
                result.color = vertex.color;
                return result;
            }

            fixed4 Frag(Fragment input) : SV_Target
            {
                return input.color;
            }
            ENDCG
        }
    }
}
